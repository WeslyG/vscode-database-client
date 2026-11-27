/** Splits a script into single statements, respecting literals and comments. */
export function splitStatements(sql: string): string[];
/** True when the text holds nothing but whitespace and comments. */
export function isOnlyComments(text: string): boolean;
