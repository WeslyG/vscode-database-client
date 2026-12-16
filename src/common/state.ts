import { isDeepStrictEqual } from "util";
import { Global } from "./global";
import * as vscode from "vscode";

// Safe to report even after a form has gone away. Store exceptions can
// contain the entire payload, so never attach the underlying exception.
export class ProfileRecoveryError extends Error {
    constructor() {
        super(vscode.l10n.t("Failed to restore the previous connection settings or credentials. Check both stores before reconnecting."));
    }
}

export class GlobalState {
    // Every profile shares a single memento value. Readers that intend to
    // write must join the queue *before* reading, even for a one-field patch.
    private static pending: Promise<void> = Promise.resolve();

    public static withProfiles<T>(action: () => Promise<T>): Promise<T> {
        const result = this.pending.then(action);
        this.pending = result.then(() => {}, () => {});
        return result;
    }

    public static async saveProfiles(key: string, previous: object, next: object, check?: () => void): Promise<void> {
        check?.();
        let acknowledged = false;
        try {
            await this.update(key, next);
            acknowledged = true;
            check?.();
        } catch {
            // VS Code can expose the new value from get() before the disk
            // write settles. Restore that optimistic update on failure too.
            if (!isDeepStrictEqual(previous, next) && isDeepStrictEqual(this.get(key), next)) {
                try {
                    await this.update(key, previous);
                } catch {
                    throw new ProfileRecoveryError();
                }
            }
            if (acknowledged) throw this.staleProfile();
            throw new Error(vscode.l10n.t("Could not save the connection settings. Check storage and try again."));
        }
    }

    public static staleProfile(): Error {
        return new Error(vscode.l10n.t("Connection settings changed. Reopen the editor before saving."));
    }

    public static update(key: string, value: unknown): Thenable<void> {
        key = getKey(key)
        return Global.context.globalState.update(key, value)
    }

    public static get<T>(key: string, defaultValue?: T): T {
        key = getKey(key)
        return Global.context.globalState.get(key, defaultValue) as T
    }
}
export function getKey(key: string): string {

    if (vscode.env.remoteName == "ssh-remote" && key.indexOf("ssh-remote") == -1) {
        return key + "ssh-remote";
    }

    return key;
}

