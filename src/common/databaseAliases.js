/**
 * Extra names a connector answers to.
 *
 * Redis speaks to KeyDB, Dragonfly and Valkey over the same protocol and through the same
 * connector, so they are aliases of one database type rather than types of their own: the
 * picker shows them together and search finds a Redis connection by any of the four names.
 */
export const DB_TYPE_ALIASES = {
    Redis: ["KeyDB", "Dragonfly", "Valkey"],
};

/** The other names this type is known by, empty for most of them. */
export function aliasesOf(dbType) {
    return (dbType && DB_TYPE_ALIASES[dbType]) || [];
}

/** "Redis / KeyDB / Dragonfly / Valkey", or just the type when it has no aliases. */
export function displayTypeName(dbType) {
    const aliases = aliasesOf(dbType);
    return aliases.length ? `${dbType} / ${aliases.join(" / ")}` : dbType;
}

/** True when the text names this type or one of its aliases, case insensitively. */
export function typeMatches(dbType, needle) {
    if (!dbType) return false;
    const query = (needle || "").trim().toLowerCase();
    if (!query) return true;
    return [dbType, ...aliasesOf(dbType)].some((name) => name.toLowerCase().includes(query));
}
