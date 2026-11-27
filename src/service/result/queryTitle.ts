/**
 * What the query tab is called.
 *
 * It used to be the word "Query" for everything that was not a table click, so three tabs of
 * the same panel were indistinguishable. The statement itself says what is being read or
 * written, which is what a person is looking for in a tab strip.
 */
export function queryTitle(sql: string, fallback = "Query"): string {
    const text = String(sql || "")
        .replace(/--[^\n]*/g, " ")
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .trim();

    // Elasticsearch: "GET /products/_search" and friends
    const es = /^\s*(?:GET|POST|PUT|DELETE|HEAD)\s+\/([^\s?/]+)/i.exec(text);
    if (es && !/\s+from\s+/i.test(text)) {
        return es[1];
    }

    const match = /\b(?:from|into|update|table)\s+([^\s(;,*]+(?:\s*\.\s*[^\s(;,*]+)*)/i.exec(text);
    if (!match) {
        return fallback;
    }
    // strip the quoting each dialect uses, and the spaces around a dotted name
    const name = match[1]
        .replace(/["'`[\]]/g, "")
        .replace(/\s*\.\s*/g, ".")
        .trim();
    return name || fallback;
}
