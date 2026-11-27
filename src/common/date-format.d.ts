/**
 * `date-format` ships no types. Only the two calls AirDB makes are declared: the
 * formatter and the pattern parser.
 */
declare module "date-format" {
    export function asString(pattern: string, date?: Date): string;
    export function parse(pattern: string, text: string): Date;
}
