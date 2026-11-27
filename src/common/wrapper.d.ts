/**
 * Identifier quoting per database type. Kept as a .js module because the webviews
 * import it too and they only resolve .js.
 */
export function wrapByDb(origin: string, databaseType?: string): string;
