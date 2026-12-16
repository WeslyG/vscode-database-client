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

export interface StatementRange {
    sql: string;
    start: number;
    code: number;
    end: number;
    comments: Array<{ start: number; end: number }>;
}
export function parseScript(sql: string, databaseType?: string, delimiter?: string): {
    statements: StatementRange[];
    directives: Array<{ start: number; end: number; delimiter: string }>;
    delimiter: string;
};
