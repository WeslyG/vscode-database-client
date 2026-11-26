import * as vscode from "vscode";
import { CacheKey } from "./constants";

/**
 * Keys that used to carry the "airdb" prefix. Renaming the extension would
 * otherwise hide every connection the user already saved, so the old values are
 * copied over once when the new key is still empty. The legacy keys are kept
 * untouched: rolling back to an older build must not lose anything either.
 */
const LEGACY_PREFIX = "airdb";

function migrateTarget(memento: vscode.Memento, key: string): void {
    const legacyKey = key.replace(/^[^.]*\./, `${LEGACY_PREFIX}.`);
    if (legacyKey === key) {
        return;
    }
    const current = memento.get(key);
    if (current !== undefined) {
        return;
    }
    const legacy = memento.get(legacyKey);
    if (legacy !== undefined) {
        memento.update(key, legacy);
    }
}

export function migrateLegacyState(context: vscode.ExtensionContext): void {
    for (const key of Object.values(CacheKey)) {
        if (typeof key !== "string") {
            continue;
        }
        migrateTarget(context.globalState, key);
        migrateTarget(context.workspaceState, key);
    }
}
