import * as vscode from "vscode";
import { Console } from "@/common/Console";
import { Node } from "@/model/interface/node";

/**
 * Credentials live in vscode.SecretStorage (the OS keychain) instead of the
 * extension state, which is a plain JSON file every process running as the user can
 * read. One entry per connection keeps the keychain list short.
 */
interface ConnectionSecret {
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

    public static isEmpty(secret: ConnectionSecret): boolean {
        return !secret || !(Object.keys(secret) as Array<keyof ConnectionSecret>).some((key) => secret[key] !== undefined);
    }

    /** Puts credentials back onto a node that was read from storage. */
    public static apply(node: Node, secret: ConnectionSecret): void {
        if (!node || !secret) return;
        if (secret.password) {
            node.password = secret.password;
            // An SSH node builds its connect config when it is created, which happens before
            // the keychain is read: the config would keep the empty password the saved record
            // had and the login would fail with "all configured authentication methods failed".
            if (node.ssh) {
                node.ssh.password = secret.password;
            }
        }
        if (secret.connectionUrl) node.connectionUrl = secret.connectionUrl;
        if (secret.secretAccessKey) node.secretAccessKey = secret.secretAccessKey;
        if (secret.sessionToken) node.sessionToken = secret.sessionToken;
        if (node.ssh) {
            if (secret.sshPassword) node.ssh.password = secret.sshPassword;
            if (secret.sshPassphrase) node.ssh.passphrase = secret.sshPassphrase;
        }
    }

    /** Removes credentials from a node or a serialized copy of one. */
    public static strip(node: Node): void {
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
            Console.debug(`secret stored for ${node.key}: ${(Object.keys(secret) as Array<keyof ConnectionSecret>).filter((k) => secret[k] !== undefined).join(", ")}`);
            return true;
        } catch (error) {
            Console.error(`secret storage rejected the write: ${error instanceof Error ? error.message : error}`);
            return false;
        }
    }

    public static async load(key: string): Promise<ConnectionSecret | undefined> {
        if (!this.secrets || !key) return undefined;
        try {
            const raw = await this.secrets.get(this.id(key));
            if (!raw) {
                Console.debug(`no secret for ${key}`);
                return undefined;
            }
            return JSON.parse(raw) as ConnectionSecret;
        } catch (error) {
            Console.error(`secret storage read failed: ${error instanceof Error ? error.message : error}`);
            return undefined;
        }
    }

    public static async forget(key: string): Promise<void> {
        if (!this.secrets || !key) return;
        try {
            await this.secrets.delete(this.id(key));
        } catch (error) {
            Console.error(`secret storage delete failed: ${error instanceof Error ? error.message : error}`);
        }
    }
}
