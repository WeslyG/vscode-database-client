import { Console } from "@/common/Console";
import { AvailabilityRegistry } from "@/service/connect/availability";
import { stat } from "fs";
import { messageOf } from "./fileTree";

/**
 * What every file-tree transport does the same way, in one place.
 *
 * FTP, SMB and SFTP had each grown their own copy of the same three ideas - bound the request,
 * notice a dead session, repeat the request once after a re-login - and the copies had drifted:
 * FTP retried a listing but not a mkdir, SMB bounded nothing at all, SFTP had no timeout. The
 * transports differ in how they talk to their server, not in how they should behave when the
 * server stops answering, so that behaviour lives here and the differences are data:
 *
 *  - `name`, the word that goes in the log ("ftp", "smb", "sftp");
 *  - `session`, the thing that can say "my socket is gone" and wake the commands waiting;
 *  - `reconnect`, how to log in again (FTP reuses its client, SMB needs a new one, SFTP a new
 *    session - the runner does not care, it only asks for a working session back);
 *  - `isLost`, which errors mean "the session died" rather than "this path does not exist";
 *  - `alive`, when a transport can check the session before using it.
 */

/** A session the runner can recover: it can be checked, dropped, and it can wake waiters. */
export interface TransportSession {
    isAlive(): boolean;
    markDead(): void;
    /** Calls `listener` when the socket dies; the returned function stops listening. */
    onClose(listener: () => void): () => void;
}

export interface TransportConfig {
    /** Short name for the log: "ftp", "smb", "sftp". */
    name: string;
    /** The session, when the transport has one that can report its own death. */
    session?: TransportSession;
    /** Availability key of the connection row, so a successful recovery clears the red. */
    connectKey?: string;
    /** An intentional profile close must never be recovered as network loss. */
    ensureCurrent?(): void;
    /** How long a request with a short answer may take. */
    commandTimeoutMs: number;
    /** How long a transfer may take: it is limited by the link, not by the server. */
    transferTimeoutMs: number;
    /** Log in again and hand back a working session. */
    reconnect(): Promise<void>;
    /** Does this error mean the session is gone rather than "the path is wrong"? */
    isLost(error: unknown): boolean;
    /** Can the session be used right now? Defaults to `session.isAlive()`, else true. */
    alive?(): boolean;
    /** Extra fields on every log line, e.g. the host. */
    context?: Record<string, unknown>;
}

/** How a transport answers: a node-style callback, as every client library here does. */
export type Responder<T> = (error: Error | null, value?: T) => void;

export interface Transport {
    readonly name: string;
    readonly commandTimeoutMs: number;
    readonly transferTimeoutMs: number;
    /** One request: timed, logged, bounded, and woken the moment the session dies. */
    attempt<T>(label: string, target: string, run: (done: Responder<T>) => void, timeoutMs?: number): Promise<T>;
    /** `attempt`, plus one recovery when the session turned out to be gone. */
    run<T>(label: string, target: string, run: (done: Responder<T>) => void, timeoutMs?: number): Promise<T>;
}

/**
 * The server's own reply is what explains a failure ("550 Delete operation failed."), but it
 * does not say what was being deleted. Every transport says it the same way:
 *
 *   /srv/a/b.txt: [550] Delete operation failed.
 *   dir/file.txt: STATUS_OBJECT_NAME_NOT_FOUND (0xC0000034) : The object name is not found.
 *
 * The code goes in front of the message when the message does not already carry it - SMB puts
 * the status name in its own text, FTP leaves a bare number.
 */
export function describeFailure(target: string, error: unknown): Error {
    const source = error instanceof Error ? error : new Error(messageOf(error));
    const code = (source as { code?: unknown }).code;
    const alreadyNamed = code === undefined || code === null || source.message.includes(String(code));
    const codeText = alreadyNamed ? "" : `[${String(code)}] `;
    const prefix = target ? `${target}: ` : "";
    return new Error(`${prefix}${codeText}${source.message}`);
}

/** The size of the local file being uploaded, for the progress bar. */
export function localFileSize(path: string): Promise<number> {
    return new Promise<number>((resolve) => {
        stat(path, (error, stats) => resolve(error || !stats ? 0 : stats.size));
    });
}

export function createTransport(config: TransportConfig): Transport {
    const isAlive = () => (config.alive ? config.alive() : config.session?.isAlive?.() ?? true);

    function attempt<T>(label: string, target: string, run: (done: Responder<T>) => void, timeoutMs = config.commandTimeoutMs): Promise<T> {
        const span = Console.span(`${config.name} ${label}`);
        Console.detail(`${config.name} ${label}`, { ...config.context, target });
        return new Promise<T>((resolve, reject) => {
            config.ensureCurrent?.();
            let settled = false;
            let unsubscribe: (() => void) | undefined;
            const finish = (error: Error | null, value?: T) => {
                if (settled) {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                unsubscribe?.();
                if (error) {
                    const described = describeFailure(target, error);
                    span.failed(described);
                    reject(described);
                } else {
                    span.done();
                    resolve(value as T);
                }
            };
            const timer = setTimeout(() => {
                finish(new Error(`${config.name} ${label} got no answer within ${Math.round(timeoutMs / 1000)} s: the server may have closed the session.`));
            }, timeoutMs);
            // a socket that dies mid-command wakes the command at once: waiting for its own
            // timeout turned a lost transfer into a bar that froze for the whole transfer limit
            unsubscribe = config.session?.onClose?.(() => finish(new Error(`${config.name}: the server closed the session.`)));
            try {
                run(finish);
            } catch (error) {
                finish(error as Error);
            }
        });
    }

    async function reconnect() {
        config.ensureCurrent?.();
        await config.reconnect();
        config.ensureCurrent?.();
    }

    async function run<T>(label: string, target: string, runner: (done: Responder<T>) => void, timeoutMs?: number): Promise<T> {
        config.ensureCurrent?.();
        let recovered = false;
        if (!isAlive()) {
            if (config.connectKey) {
                // the row turns red before anything is retried: the session really is gone, and
                // the user asked to see that, not to have it hidden behind a silent retry
                AvailabilityRegistry.markOffline(config.connectKey, new Error(`${config.name}: the session is gone.`), 1, 0);
            }
            Console.info(`${config.name} ${label}: the session is gone, logging in again`);
            await reconnect();
            recovered = true;
        }
        try {
            const result = await attempt(label, target, runner, timeoutMs);
            config.ensureCurrent?.();
            if (recovered && config.connectKey) {
                // the work went through, so the row is not offline any more
                AvailabilityRegistry.markOnline(config.connectKey);
            }
            return result;
        } catch (error) {
            config.ensureCurrent?.();
            if (!config.isLost(error)) {
                throw error;
            }
            Console.info(`${config.name} ${label}: ${messageOf(error)}`);
            // the client may still be holding the unanswered request; dropping the session is
            // what stops the next click from waiting for the same timeout again
            config.session?.markDead?.();
            await reconnect();
            config.ensureCurrent?.();
            if (config.connectKey) {
                AvailabilityRegistry.markOnline(config.connectKey);
            }
            Console.info(`${config.name} ${label}: logged in again, repeating the request`);
            const result = await attempt(label, target, runner, timeoutMs);
            config.ensureCurrent?.();
            return result;
        }
    }

    return {
        name: config.name,
        commandTimeoutMs: config.commandTimeoutMs,
        transferTimeoutMs: config.transferTimeoutMs,
        attempt,
        run,
    };
}
