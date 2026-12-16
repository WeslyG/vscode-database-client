import { Client, SFTPWrapper } from "ssh2";
import { l10n } from "vscode";
import type { ConnectConfig } from "ssh2";
import { Console } from "@/common/Console";
import { SSHConfig } from "@/model/interface/sshConfig";
import { buildConnectConfig } from "./sshConfigResolver";

/**
 * One logged-in SSH session with its SFTP subsystem.
 *
 * A session is either usable or gone; there is no "maybe". The socket is the only truth ssh2
 * gives us, so it is checked before the session is handed out, and the close handlers mark it
 * dead immediately.
 */
export class SshSession {

    private closed = false;

    constructor(
        readonly profile: string,
        readonly client: Client,
        readonly sftp: SFTPWrapper,
        private readonly onGone: (session: SshSession) => void,
    ) {
        const gone = () => {
            this.closed = true;
            this.onGone(this);
        };
        // 'error' can fire without a following 'close', and 'close' without 'error'
        client.on("close", gone).on("end", gone).on("error", gone);
    }

    public get isAlive(): boolean {
        if (this.closed) {
            return false;
        }
        const socket = (this.client as unknown as { _sock?: { destroyed?: boolean; writable?: boolean } })._sock;
        return !(socket && (socket.destroyed || socket.writable === false));
    }

    public close(): void {
        if (this.closed) {
            return;
        }
        this.closed = true;
        try {
            this.sftp?.end?.();
        } catch (ignored) {
            // the subsystem may already be gone; ending the client is what matters
        }
        try {
            this.client.end();
        } catch (ignored) {
            // a client that never connected has nothing to end
        }
        this.onGone(this);
    }
}

export interface SshSessionOptions {
    sessionId?: string;
    connectTimeoutMs?: number;
    sftpTimeoutMs?: number;
}

/** ssh2 waits 20s by default with no feedback, and never gives up on a hung sftp request. */
const CONNECT_TIMEOUT_MS = 10_000;
const SFTP_TIMEOUT_MS = 10_000;
/** Keeps an idle session from being dropped by a NAT or a firewall. */
const KEEPALIVE_INTERVAL_MS = 15_000;
const KEEPALIVE_COUNT_MAX = 3;

/**
 * Owns every SSH session the extension opens.
 *
 * There used to be three ways to log in (the tree, the connect form, the file tree client) and
 * a cache that handed back whatever it had: two clicks at the same time opened two TCP
 * sessions and leaked one, a server that closed the link left a corpse in the cache, and an
 * sftp request that never answered left the caller waiting forever. Here there is one way in:
 * a login is single-flight per host, bounded by timeouts, kept alive, and closed explicitly.
 */
export class SshSessionManager {

    private readonly sessions = new Map<string, SshSession>();
    private readonly opening = new Map<string, { profile: string; login: Promise<SshSession>; controller: AbortController }>();

    /** Overridden in tests, which have no ssh2 server to talk to. */
    public clientFactory: () => Client = () => new Client();

    public static keyOf(config: SSHConfig, sessionId?: string): string {
        return JSON.stringify([config.key, config.host, config.port, config.username, sessionId]);
    }

    public async getSftp(config: SSHConfig, options: SshSessionOptions = {}): Promise<SFTPWrapper> {
        return (await this.getSession(config, options)).sftp;
    }

    /**
     * The live session for this host, logging in when there is none.
     *
     * Concurrent callers share one login: the second call waits for the first instead of
     * dialling again, which is what used to leak a session per extra click.
     */
    public getSession(config: SSHConfig, options: SshSessionOptions = {}): Promise<SshSession> {
        const key = SshSessionManager.keyOf(config, options.sessionId);
        const cached = this.sessions.get(key);
        if (cached) {
            if (cached.isAlive) {
                return Promise.resolve(cached);
            }
            this.forget(key, cached);
        }
        const pending = this.opening.get(key);
        if (pending) {
            return pending.login;
        }
        const controller = new AbortController();
        const login = this.login(config, key, options, controller.signal).finally(() => {
            if (this.opening.get(key)?.login === login) {
                this.opening.delete(key);
            }
        });
        this.opening.set(key, { profile: config.key, login, controller });
        return login;
    }

    /** True when a session for this host is cached and still usable. */
    public isConnected(config: SSHConfig): boolean {
        return this.sessions.get(SshSessionManager.keyOf(config))?.isAlive === true;
    }

    /** Drops the session so the next call logs in again. */
    public invalidate(config: SSHConfig): void {
        this.close(config);
    }

    public close(config: SSHConfig, sessionId?: string): void {
        const key = SshSessionManager.keyOf(config, sessionId);
        Console.debug(`ssh close ${config.username}@${config.host}:${config.port}`);
        this.abort(key);
        const session = this.sessions.get(key);
        if (session) {
            session.close();
        }
        this.sessions.delete(key);
    }

    private abort(key: string): void {
        const pending = this.opening.get(key);
        this.opening.delete(key);
        pending?.controller.abort();
    }

    public closeProfile(profile: string): void {
        for (const [key, pending] of this.opening) {
            if (pending.profile === profile) this.abort(key);
        }
        for (const session of this.sessions.values()) {
            if (session.profile === profile) session.close();
        }
    }

    /** Used when the extension goes away: nothing may outlive it. */
    public closeAll(): void {
        Console.info(`ssh: closing ${this.sessions.size} session(s)`);
        for (const key of this.opening.keys()) this.abort(key);
        for (const session of [...this.sessions.values()]) {
            session.close();
        }
        this.sessions.clear();
    }

    private forget(key: string, session: SshSession): void {
        if (this.sessions.get(key) === session) {
            this.sessions.delete(key);
        }
    }

    private login(config: SSHConfig, key: string, options: SshSessionOptions, signal: AbortSignal): Promise<SshSession> {
        const connectTimeoutMs = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
        const sftpTimeoutMs = options.sftpTimeoutMs ?? SFTP_TIMEOUT_MS;

        let connectConfig: ConnectConfig;
        try {
            connectConfig = buildConnectConfig(config);
        } catch (error) {
            // a missing private key is a real misconfiguration: report it, do not dial
            Console.info(`ssh: cannot build a config for ${config.host}: ${(error as Error)?.message}`);
            return Promise.reject(error);
        }

        const span = Console.span(`ssh login ${config.username}@${config.host}:${config.port}`);
        Console.detail("ssh login", {
            host: config.host,
            port: config.port,
            username: config.username,
            auth: config.type || (config.privateKeyPath ? "privateKeyPath" : config.password ? "password" : "agent"),
            hasPassphrase: !!config.passphrase,
        });
        return new Promise<SshSession>((resolve, reject) => {
            const client = this.clientFactory();
            let settled = false;
            let timer: ReturnType<typeof setTimeout> | undefined;
            let sftpTimer: ReturnType<typeof setTimeout> | undefined;

            const fail = (error: Error) => {
                if (settled) {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                clearTimeout(sftpTimer);
                try {
                    client.destroy();
                } catch (ignored) {
                    // already gone
                }
                span.failed(error);
                reject(error);
            };

            signal.addEventListener("abort", () => fail(new Error(l10n.t("Connection is dead!"))), { once: true });
            timer = setTimeout(
                () => fail(new Error(`SSH handshake timed out after ${Math.round(connectTimeoutMs / 1000)}s`)),
                connectTimeoutMs,
            );

            client.on("ready", () => {
                if (settled) return;
                // the handshake can succeed while the subsystem request never answers, which
                // used to leave the promise pending and the row spinning forever
                sftpTimer = setTimeout(
                    () => fail(new Error("SSH connected but the SFTP subsystem did not start")),
                    sftpTimeoutMs,
                );
                client.sftp((error, sftp) => {
                    clearTimeout(sftpTimer);
                    if (settled) {
                        return;
                    }
                    if (error || !sftp) {
                        fail(error || new Error("SSH connected without an SFTP subsystem"));
                        return;
                    }
                    settled = true;
                    clearTimeout(timer);
                    const session = new SshSession(config.key, client, sftp, (gone) => this.forget(key, gone));
                    this.sessions.set(key, session);
                    span.done("ready");
                    resolve(session);
                });
            })
                .on("error", (error: Error) => fail(error))
                .on("close", () => fail(new Error("SSH connection closed before it was ready")))
                .on("end", () => fail(new Error("SSH connection ended before it was ready")))
                .on("timeout", () => fail(new Error("SSH handshake timed out")))
                .on("keyboard-interactive", (_name: string, _instructions: string, _lang: string, prompts: unknown[], finish: (answers: string[]) => void) => {
                    finish(prompts.map(() => config.password ?? ""));
                });

            try {
                client.connect({
                    ...connectConfig,
                    keepaliveInterval: KEEPALIVE_INTERVAL_MS,
                    keepaliveCountMax: KEEPALIVE_COUNT_MAX,
                });
            } catch (error) {
                fail(error instanceof Error ? error : new Error(String(error)));
            }
        });
    }
}

export const SshSessions = new SshSessionManager();
