/**
 * `sqlstring` ships no types. Only the call AirDB makes is declared: escaping a
 * value into a SQL literal.
 */
declare module "sqlstring" {
    export function escape(value: unknown, stringifyObjects?: boolean, timeZone?: string): string;
}
