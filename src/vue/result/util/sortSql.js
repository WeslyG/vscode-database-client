// Sorting a grid: the statement that re-runs the query with an ORDER BY.
//
// The page used to rewrite its own SQL with four chained regexes:
//
//   sql.replace(/\n/, " ").replace(";", "").replace(/order by .+? (desc|asc)?/gi, "")
//      .replace(/\s?(limit.+)?$/i, ` ORDER BY ${field} ${order} $1 `)
//
// Each of them could hit text that is not a clause: `replace(";", "")` removed the first semicolon
// anywhere, so `select 'a;b' from t` was sorted as `select 'ab' from t`, and the LIMIT regex
// reached inside a subquery, so sorting `select * from (select * from t limit 5) x` produced
// `... ORDER BY f asc limit 5) x` - broken SQL. This module finds the clauses instead of guessing:
// it masks string literals and comments, tracks parentheses, and only rewrites what is at the top
// level of the statement.

/** Where each top-level clause starts, in a string whose literals are masked out. */
function clausePositions(sql) {
    const mask = maskLiterals(sql);
    const positions = { orderBy: -1, limit: -1, offset: -1, fetch: -1 };
    const depthAt = topLevelMap(sql);
    const find = (pattern, key) => {
        const regex = new RegExp(pattern, "gi");
        let match;
        while ((match = regex.exec(mask)) !== null) {
            if (depthAt[match.index] === 0) {
                if (positions[key] === -1 || match.index < positions[key]) {
                    positions[key] = match.index;
                }
                return;
            }
        }
    };
    find("\\border\\s+by\\b", "orderBy");
    find("\\blimit\\b", "limit");
    find("\\boffset\\b", "offset");
    find("\\bfetch\\b", "fetch");
    return positions;
}

/** The ranges of the statement that are a literal or a comment. */
function literalRanges(sql) {
    const ranges = [];
    let i = 0;
    while (i < sql.length) {
        const char = sql[i];
        if (char === "'") {
            const start = i;
            i++;
            while (i < sql.length) {
                if (sql[i] === "'") {
                    if (sql[i + 1] === "'") {
                        i += 2;
                        continue;
                    }
                    i++;
                    break;
                }
                i++;
            }
            ranges.push({ start, end: i, kind: "string" });
            continue;
        }
        if (char === "-" && sql[i + 1] === "-") {
            const start = i;
            while (i < sql.length && sql[i] !== "\n") {
                i++;
            }
            ranges.push({ start, end: i, kind: "line" });
            continue;
        }
        if (char === "/" && sql[i + 1] === "*") {
            const start = i;
            i += 2;
            while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) {
                i++;
            }
            i = Math.min(i + 2, sql.length);
            ranges.push({ start, end: i, kind: "block" });
            continue;
        }
        i++;
    }
    return ranges;
}

/** The statement with every string literal and comment replaced by spaces, same length. */
function maskLiterals(sql) {
    const chars = sql.split("");
    for (const range of literalRanges(sql)) {
        for (let i = range.start; i < range.end; i++) {
            chars[i] = " ";
        }
    }
    return chars.join("");
}

/**
 * A line comment at the end of the statement would swallow the ORDER BY that is appended after it,
 * so it is dropped: the grid is re-running the statement, and a trailing note is not part of it.
 */
function stripTrailingLineComment(sql) {
    for (const range of literalRanges(sql)) {
        if (range.kind === "line" && sql.slice(range.end).trim() === "") {
            return sql.slice(0, range.start);
        }
    }
    return sql;
}

/** Paren depth at every character, so a clause inside a subquery can be told apart. */
function topLevelMap(sql) {
    const depth = Array.from({ length: sql.length }, () => 0);
    const mask = maskLiterals(sql);
    let current = 0;
    for (let i = 0; i < sql.length; i++) {
        depth[i] = current;
        if (mask[i] === "(") {
            current++;
        } else if (mask[i] === ")") {
            current = Math.max(0, current - 1);
        }
    }
    return depth;
}

const stripTrailingSemicolon = (sql) => sql.trim().replace(/;+\s*$/, "");

/**
 * The same statement, sorted by `field` in `order` (asc/desc), with its own ORDER BY replaced and
 * its LIMIT/OFFSET/FETCH kept at the end where SQL requires them.
 *
 * @param {string} sql    the statement that produced the grid
 * @param {string} field  the column to sort by
 * @param {string} order  "asc" or "desc"
 * @param {(name: string) => string} [wrap] identifier quoting for the dialect
 */
export function sortSqlOf(sql, field, order, wrap) {
    const text = stripTrailingSemicolon(String(sql || ""));
    if (!text || !field || !order) {
        return "";
    }
    const positions = clausePositions(text);
    const tailStart = [positions.limit, positions.offset, positions.fetch]
        .filter((position) => position >= 0)
        .sort((left, right) => left - right)[0];
    // an ORDER BY before the LIMIT is part of the tail; one after it cannot exist in valid SQL
    let headEnd = text.length;
    if (positions.orderBy >= 0) {
        headEnd = positions.orderBy;
    } else if (tailStart !== undefined && tailStart >= 0) {
        headEnd = tailStart;
    }
    const head = stripTrailingLineComment(text.slice(0, headEnd)).trimEnd();
    const tail = (tailStart !== undefined && tailStart >= 0 && tailStart >= headEnd)
        ? text.slice(tailStart).trim()
        : "";
    const column = wrap ? wrap(field) : field;
    const sorted = `${head} ORDER BY ${column} ${order}${tail ? ` ${tail}` : ""}`;
    return `${sorted.replace(/\s+/g, " ").trim()};`;
}
