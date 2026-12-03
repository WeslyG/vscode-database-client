import * as path from "path";

/**
 * Opening a value of a keyspace without schemas as a file: etcd and ZooKeeper both hand a value to
 * the editor through a temporary file, and both need the same three decisions - what the item is
 * called, whether the value is JSON, and whether it is small enough to open at all.
 *
 * The two nodes used to carry a copy each, and the copies had drifted. One of them is enough.
 */

/** Bigger than this and the editor is the wrong tool for it. */
export const MAX_PREVIEW_BYTES = 1024 * 1024;

/** The last segment of a flat key path, for a tree label. "/" for the root. */
export function labelFromPath(value: string): string {
    const normalized = String(value || "/").replace(/\/+$/g, "");
    if (!normalized) {
        return "/";
    }
    return normalized.split("/").filter(Boolean).pop() || "/";
}

/** Whether the value is JSON worth naming .json: it has to parse, not just start with a brace. */
export function looksLikeJson(content: string): boolean {
    const trimmed = String(content || "").trim();
    if (!trimmed || !/^[[{]/.test(trimmed)) {
        return false;
    }
    try {
        JSON.parse(trimmed);
        return true;
    } catch {
        return false;
    }
}

/**
 * The name of the temporary file: the key's last segment, with the characters a file name cannot
 * hold replaced, and an extension guessed from the value when the name does not bring one.
 */
export function previewFileName(baseName: string, content: string): string {
    const safe = String(baseName || "").replace(/[\\/:*?"<>|]/g, "_") || "value";
    if (path.extname(safe)) {
        return safe;
    }
    return `${safe}${looksLikeJson(content) ? ".json" : ".txt"}`;
}

/** Whether a value of this many bytes is too big to open. */
export function exceedsPreviewLimit(bytes: number): boolean {
    return Number(bytes) > MAX_PREVIEW_BYTES;
}
