/**
 * `src/service/format/sqlFormatter.js` ships as plain JS with no declaration of its
 * own, so the strict pass cannot infer the one function used here. The declaration
 * lives next to its only consumer instead of in `src/service` to keep that tree
 * untouched; move it beside the module once it gains a `.d.ts` of its own.
 */
declare module "@/service/format/sqlFormatter" {
    const formatter: {
        format(sql: string, cfg?: { language?: string; indent?: string; params?: unknown }): string;
    };
    export default formatter;
}
