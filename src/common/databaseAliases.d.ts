/**
 * Types for databaseAliases.js, which lives in plain JavaScript because the webview bundle
 * resolves only .vue and .js: the connect form and the tree filter have to share one list.
 */

/** Extra names a database type answers to, keyed by the type used in a connection. */
export declare const DB_TYPE_ALIASES: { [dbType: string]: string[] };

/** The other names this type is known by, empty for most of them. */
export declare function aliasesOf(dbType?: string): string[];

/** "Redis / KeyDB / Dragonfly / Valkey", or just the type when it has no aliases. */
export declare function displayTypeName(dbType: string): string;

/** True when the text names this type or one of its aliases, case insensitively. */
export declare function typeMatches(dbType: string | undefined, needle: string): boolean;
