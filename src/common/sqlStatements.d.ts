/** Which database's statement syntax a split follows. */
export function dialectOf(databaseType?: string): {
    hashComment: boolean;
    backslashEscape: boolean;
    dollarQuote: boolean;
    qQuote: boolean;
};
/** Splits a script into single statements, respecting literals and comments. */
export function splitStatements(sql: string, databaseType?: string): string[];
/** True when the text holds nothing but whitespace and comments. */
export function isOnlyComments(text: string): boolean;
