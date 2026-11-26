import * as vscode from "vscode";
import { Console } from "@/common/Console";
import { Node } from "@/model/interface/node";

/**
 * Credentials live in vscode.SecretStorage (the OS keychain) instead of the
 * extension state, which is a plain JSON file every process running as the user can
 * read. One entry per connection keeps the keychain list short.
 */
export interface ConnectionSecret {
    password?: string;
    sshPassword?: string;
    sshPassphrase?: string;
    secretAccessKey?: string;
    sessionToken?: string;
    connectionUrl?: string;
}

const SECRET_PREFIX = "dbclient.secret";

export class SecretStore {

    private static secrets: vscode.SecretStorage | undefined;

    public static init(secrets: vscode.SecretStorage): void {
        this.secrets = secrets;
    }

    public static isEnabled(): boolean {
        return !!this.secrets;
    }

    /** Stable keychain id for one connection. */
    public static id(key: string): string {
        return `${SECRET_PREFIX}.${key}`;
    }

    /** Reads the credential fields off a node. */
    public static extract(node: Node): ConnectionSecret {
        return {
            password: node?.password || undefined,
            sshPassword: node?.ssh?.password || undefined,
            sshPassphrase: node?.ssh?.passphrase || undefined,
            secretAccessKey: node?.secretAccessKey || undefined,
            sessionToken: node?.sessionToken || undefined,
            connectionUrl: node?.connectionUrl || undefined,
        };
    }

    /** True when the object carries credential fields at all, empty or not. */
    public static hasSecretFields(node: any): boolean {
        if (!node) return false;
        if (node.password !== undefined || node.secretAccessKey !== undefined
            || node.sessionToken !== undefined || node.connectionUrl !== undefined) {
            return true;
        }
        return !!node.ssh && (node.ssh.password !== undefined || node.ssh.passphrase !== undefined);
    }

    public static isEmpty(secret: ConnectionSecret): boolean {
        return !secret || !Object.keys(secret).some((key) => secret[key] !== undefined);
    }

    /** Puts credentials back onto a node that was read from storage. */
    public static apply(node: Node, secret: ConnectionSecret): void {
        if (!node || !secret) return;
        if (secret.password) node.password = secret.password;
        if (secret.connectionUrl) node.connectionUrl = secret.connectionUrl;
        if (secret.secretAccessKey) node.secretAccessKey = secret.secretAccessKey;
        if (secret.sessionToken) node.sessionToken = secret.sessionToken;
        if (node.ssh) {
            if (secret.sshPassword) node.ssh.password = secret.sshPassword;
            if (secret.sshPassphrase) node.ssh.passphrase = secret.sshPassphrase;
        }
    }

    /** Removes credentials from a node or a serialized copy of one. */
    public static strip(node: any): void {
        if (!node) return;
        node.password = undefined;
        node.secretAccessKey = undefined;
        node.sessionToken = undefined;
        node.connectionUrl = undefined;
        if (node.ssh) {
            node.ssh.password = undefined;
            node.ssh.passphrase = undefined;
        }
    }

    /**
     * Stores the node's credentials. Returns false when the keychain rejected the
     * write, in which case the caller must keep the plaintext rather than lose it.
     */
    public static async save(node: Node): Promise<boolean> {
        if (!this.secrets || !node || !node.key) return false;
        const secret = this.extract(node);
        if (this.isEmpty(secret)) {
            await this.forget(node.key);
            return true;
        }
        try {
            await this.secrets.store(this.id(node.key), JSON.stringify(secret));
            return true;
        } catch (error) {
            Console.log(`secret storage rejected the write: ${error?.message || error}`);
            return false;
        }
    }

    public static async load(key: string): Promise<ConnectionSecret | undefined> {
        if (!this.secrets || !key) return undefined;
        try {
            const raw = await this.secrets.get(this.id(key));
            if (!raw) return undefined;
            return JSON.parse(raw) as ConnectionSecret;
        } catch (error) {
            Console.log(`secret storage read failed: ${error?.message || error}`);
            return undefined;
        }
    }

    public static async forget(key: string): Promise<void> {
        if (!this.secrets || !key) return;
        try {
            await this.secrets.delete(this.id(key));
        } catch (error) {
            Console.log(`secret storage delete failed: ${error?.message || error}`);
        }
    }

    /**
     * Moves credentials that are still sitting in plain text in the given connection
     * map into the keychain. Returns true when the map had to be rewritten, so the
     * caller can persist it.
     */
    public static async migrate(connections: { [key: string]: any }): Promise<boolean> {
        if (!this.secrets || !connections) return false;
        let changed = false;
        for (const key of Object.keys(connections)) {
            const stored = connections[key];
            if (!stored) continue;
            const secret = this.extract(stored as Node);
            if (this.isEmpty(secret)) {
                // an empty password still leaves "password": "" behind; drop it so
                // the state file does not look like it holds a credential
                if (this.hasSecretFields(stored)) {
                    this.strip(stored);
                    changed = true;
                }
                continue;
            }
            try {
                await this.secrets.store(this.id(key), JSON.stringify(secret));
            } catch (error) {
                // keep the plaintext: losing a password is worse than leaving it be
                Console.log(`secret storage rejected the migration of ${key}: ${error?.message || error}`);
                continue;
            }
            this.strip(stored);
            changed = true;
        }
        return changed;
    }

    /**
     * Secrets used to be scoped per connection target (dbclient.secret.g.<key> /
     * .w.<key>). There is one local store now, so fold those into the flat id.
     */
    public static async migrateLegacyScope(): Promise<void> {
        if (!this.secrets) return;
        try {
            for (const id of await this.secrets.keys()) {
                const legacy = /^dbclient\.secret\.[gw]\.(.+)$/.exec(id);
                if (!legacy) continue;
                const flat = this.id(legacy[1]);
                const value = await this.secrets.get(id);
                if (value && !(await this.secrets.get(flat))) {
                    await this.secrets.store(flat, value);
                }
                await this.secrets.delete(id);
            }
        } catch (error) {
            Console.log(`secret scope migration failed: ${error?.message || error}`);
        }
    }

    /**
     * Drops keychain entries for connections that no longer exist. Takes full ids
     * (see id()).
     */
    public static async prune(liveIds: string[]): Promise<void> {
        if (!this.secrets) return;
        const live = new Set(liveIds);
        try {
            for (const id of await this.secrets.keys()) {
                if (!id.startsWith(SECRET_PREFIX + ".")) continue;
                if (!live.has(id)) {
                    await this.secrets.delete(id);
                }
            }
        } catch (error) {
            Console.log(`secret storage prune failed: ${error?.message || error}`);
        }
    }
}
