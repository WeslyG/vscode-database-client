/**
 * The table a FROM clause names, split into its parts.
 *
 * "demo"."customers" -> { schema: "demo", table: "customers" }
 *
 * The tree knows a table by its own label, so a qualified name has to be reduced to that
 * label before it can be looked up. Quotes, backticks and brackets are dropped from each
 * part, and a dot inside quotes stays part of the name.
 */
function parseTableReference(text) {
    const cleaned = String(text || "")
        .replace(/[;)]+\s*$/, "")
        .trim();
    const parts = [];
    let current = "";
    let quote = "";
    for (const char of cleaned) {
        if (quote) {
            if (char === quote) {
                quote = "";
            } else {
                current += char;
            }
            continue;
        }
        if (char === '"' || char === "`" || char === "'") {
            quote = char;
            continue;
        }
        if (char === "[") {
            quote = "]";
            continue;
        }
        if (char === ".") {
            parts.push(current);
            current = "";
            continue;
        }
        current += char;
    }
    parts.push(current);
    const table = parts[parts.length - 1].trim();
    const schema = parts.length > 1 ? parts[parts.length - 2].trim() : undefined;
    return { schema: schema || undefined, table };
}

module.exports = { parseTableReference };
