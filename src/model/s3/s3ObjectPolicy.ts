import * as path from "path";

/**
 * What the S3 tree does with one object: whether it can be opened in the editor, which icon it
 * gets, and how long a presigned URL may live.
 *
 * These are small decisions, but each of them is a rule the user meets: a 40 MB archive must not be
 * pulled into the editor, an extension the editor cannot show as text must be refused with a reason
 * instead of a window of garbage, and the presigned URL has a hard limit of seven days that the
 * server enforces with a cryptic error if we let it through.
 */

/** Bigger than this and the editor is the wrong tool for it. */
export const MAX_OPEN_BYTES = 10 * 1024 * 1024;

/**
 * Extensions the editor cannot show as text. Opening one of these used to put binary bytes in a
 * temporary file and let the editor draw them.
 */
export const BLOCKED_OPEN_EXTENSIONS = [".gz", ".exe", ".7z", ".jar", ".bin", ".tar", ".zip", ".rar", ".pdf"];

/** The longest life S3 allows for a presigned URL: seven days. */
export const MAX_PRESIGNED_SECONDS = 604800;

export type OpenRefusal = "too-large" | "blocked-type";

/** The lowercased extension of a name, with the dot, or "" when it has none. */
export function extensionOf(name: string): string {
    return path.extname(String(name ?? "")).toLowerCase();
}

/**
 * Why an object cannot be opened in the editor, or undefined when it can. Size wins over the
 * extension: a 40 MB archive is refused for its size, which is the more useful reason.
 */
export function openRefusalOf(name: string, size: number | undefined, limit: number = MAX_OPEN_BYTES): OpenRefusal | undefined {
    if (Number(size ?? 0) > limit) {
        return "too-large";
    }
    if (BLOCKED_OPEN_EXTENSIONS.includes(extensionOf(name))) {
        return "blocked-type";
    }
    return undefined;
}

/** The icon file name for an object, from its extension. */
export function iconFor(name: string): string {
    switch (extensionOf(name).replace(".", "")) {
        case "pub":
        case "pem":
            return "key.svg";
        case "ts":
            return "typescript.svg";
        case "log":
            return "log.svg";
        case "sql":
            return "sql.svg";
        case "xml":
            return "xml.svg";
        case "html":
            return "html.svg";
        case "java":
        case "class":
            return "java.svg";
        case "js":
        case "map":
            return "javascript.svg";
        case "yml":
        case "yaml":
            return "yaml.svg";
        case "json":
            return "json.svg";
        case "sh":
            return "console.svg";
        case "cfg":
        case "conf":
            return "settings.svg";
        case "rar":
        case "zip":
        case "7z":
        case "gz":
        case "tar":
            return "zip.svg";
        default:
            return "file.svg";
    }
}

/**
 * The lifetime of a presigned URL, in seconds. An empty answer keeps the default of an hour; a
 * number outside 1..604800 is not a lifetime the server accepts, so it is not a lifetime at all.
 */
export function presignedExpiryOf(input: unknown, fallbackSeconds = 3600): number | undefined {
    const text = String(input ?? "").trim();
    const seconds = text === "" ? fallbackSeconds : Number(text);
    if (!Number.isInteger(seconds) || seconds <= 0 || seconds > MAX_PRESIGNED_SECONDS) {
        return undefined;
    }
    return seconds;
}
