import * as vscode from "vscode";
import { DatabaseType } from "@/common/constants";
import { ProfileRecoveryError } from "@/common/state";
import type { Node } from "@/model/interface/node";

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
    esToken?: string;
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

    public static unavailable(): Error {
        return new Error(vscode.l10n.t("Cannot access saved credentials. Unlock the keychain and reopen Edit Connection."));
    }

    /** Reads the credential fields off a node. */
    public static extract(node: Node, includeEmpty = false): ConnectionSecret {
        const field = (value?: string) => typeof value === "string" && (value || includeEmpty) ? value : undefined;
        return {
            password: field(node?.password),
            sshPassword: field(node?.ssh?.password),
            sshPassphrase: field(node?.ssh?.passphrase),
            secretAccessKey: field(node?.secretAccessKey),
            esToken: field(node?.esToken),
            sessionToken: field(node?.sessionToken),
            connectionUrl: field(node?.connectionUrl),
        };
    }

    public static isEmpty(secret: ConnectionSecret): boolean {
        return !secret || !(Object.keys(secret) as Array<keyof ConnectionSecret>).some((key) => secret[key] !== undefined);
    }

    /** A form sends an empty string when the user erased a value. A missing
     * field could mean a partial edit and must never remove a saved value. */
    public static requireComplete(initial: ConnectionSecret, node: Node): void {
        const submitted = this.extract(node, true);
        for (const key of Object.keys(initial) as Array<keyof ConnectionSecret>) {
            if (initial[key] !== undefined && submitted[key] === undefined) throw this.unavailable();
        }
    }

    /** Puts credentials back onto a node that was read from storage. */
    public static apply(node: Node, secret: ConnectionSecret): void {
        if (!node || !secret) return;
        if (secret.password) {
            node.password = secret.password;
            // An SSH node builds its connect config when it is created, which happens before
            // the keychain is read: the config would keep the empty password the saved record
            // had and the login would fail with "all configured authentication methods failed".
            if (node.dbType === DatabaseType.SSH && node.ssh) {
                node.ssh.password = secret.password;
            }
        }
        if (secret.esToken) node.esToken = secret.esToken;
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
        node.esToken = undefined;
        if (node.ssh) {
            node.ssh.password = undefined;
            node.ssh.passphrase = undefined;
        }
    }

    /** Missing and unreadable entries must stay distinguishable. Never forward a
     * keychain exception, which can contain the serialized value, to the UI or log. */
    public static async load(key: string): Promise<ConnectionSecret | undefined> {
        if (!this.secrets || !key) throw this.unavailable();
        try {
            const raw = await this.secrets.get(this.id(key));
            if (raw === undefined) return undefined;
            const secret = JSON.parse(raw);
            if (!secret || typeof secret !== "object" || Array.isArray(secret)
                || Object.values(secret).some(value => typeof value !== "string")) throw this.unavailable();
            const fields = this.extract({} as Node);
            if (Object.keys(secret).some(name => !Object.prototype.hasOwnProperty.call(fields, name))) throw this.unavailable();
            return secret;
        } catch {
            throw this.unavailable();
        }
    }

    public static async save(node: Node, intent: "replace" | "clear" = "replace", commit?: () => Promise<void>): Promise<void> {
        const secret: ConnectionSecret = intent === "clear" ? {} : this.extract(node);
        if (!this.secrets || (intent === "replace" && this.isEmpty(secret))) throw this.unavailable();
        const previous = await this.load(node.key);
        // Removing a disabled tunnel's public SSH block hides its credentials
        // from the form. Only an explicit empty field can clear a hidden value.
        // Standalone SSH uses the same password at the top level and in ssh.
        if (previous && node.dbType !== DatabaseType.SSH) {
            const submitted = this.extract(node, true);
            for (const field of ["sshPassword", "sshPassphrase"] as const) {
                if (previous[field] === undefined || submitted[field] !== undefined) continue;
                if (node.usingSSH) throw this.unavailable();
                secret[field] = previous[field];
            }
        }
        await this.change(node.key, previous, this.isEmpty(secret) ? undefined : secret, commit);
    }

    public static async forget(key: string, commit?: () => Promise<void>): Promise<void> {
        await this.change(key, await this.load(key), undefined, commit);
    }

    private static async change(key: string, previous: ConnectionSecret | undefined, next: ConnectionSecret | undefined,
        commit?: () => Promise<void>): Promise<void> {
        const secrets = this.secrets;
        if (!secrets) throw this.unavailable();
        const write = (value?: ConnectionSecret) => value === undefined
            ? secrets.delete(this.id(key))
            : secrets.store(this.id(key), JSON.stringify(value));
        try {
            await write(next);
        } catch {
            throw this.unavailable();
        }
        try {
            await commit?.();
        } catch (error) {
            try {
                await write(previous);
            } catch {
                throw new ProfileRecoveryError();
            }
            throw error;
        }
    }
}
