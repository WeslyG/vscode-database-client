/**
 * The `INFO keyspace` answer, as the tree needs it: which database holds how many keys.
 *
 * The parse used to live inside the connection node and assumed the answer was split by CRLF with
 * a trailing newline: it dropped the first and the last line unconditionally. An answer that ends
 * without a newline lost its last database, and one that arrives with plain LF lost everything.
 * A malformed line crashed the whole list. None of that is worth losing the tree over.
 */
export interface KeyspaceEntry {
    keys: number;
    expires: number;
    /** The average time to live, in milliseconds; -1 when the server does not report it. */
    avgTtl: number;
}

const numberField = (fields: Map<string, string>, name: string, fallback: number): number => {
    const raw = fields.get(name);
    if (raw === undefined) {
        return fallback;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
};

/**
 * Reads an `INFO keyspace` reply. Lines look like `db0:keys=12,expires=3,avg_ttl=0`; the reply
 * starts with a `# Keyspace` comment, may use CRLF or LF, and may or may not end with a newline.
 */
export function parseKeyspaceInfo(text: string): Record<string, KeyspaceEntry> {
    const result: Record<string, KeyspaceEntry> = {};
    for (const line of String(text ?? "").split(/\r?\n/)) {
        const trimmed = line.trim();
        // the header comment, blank lines and anything else that is not a database
        if (!trimmed || trimmed.startsWith("#")) {
            continue;
        }
        const separator = trimmed.indexOf(":");
        if (separator <= 0) {
            continue;
        }
        const name = trimmed.slice(0, separator).trim();
        const fields = new Map<string, string>();
        for (const part of trimmed.slice(separator + 1).split(",")) {
            const equals = part.indexOf("=");
            if (equals <= 0) {
                continue;
            }
            fields.set(part.slice(0, equals).trim(), part.slice(equals + 1).trim());
        }
        result[name] = {
            keys: numberField(fields, "keys", 0),
            expires: numberField(fields, "expires", 0),
            avgTtl: numberField(fields, "avg_ttl", -1),
        };
    }
    return result;
}
