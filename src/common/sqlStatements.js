/**
 * Splitting a script into single statements.
 *
 * Drivers that speak one statement per call (node:sqlite, the Cassandra driver) need the
 * text cut first, and the query runner cuts a batch the same way. The split has to respect
 * strings, quoted identifiers, bracket identifiers, CQL `$$` bodies and comments, otherwise
 * a semicolon inside a literal silently truncates the statement.
 *
 * The syntax is not the same everywhere: MySQL also ends a line with `#`, and a backslash
 * escapes the next character inside a literal; PostgreSQL has `$tag$ ... $tag$` bodies and
 * only treats a backslash as an escape in `E'...'`; Oracle has `q'[...]'`. A splitter that
 * knows none of this cuts a correct statement in half, so the database type picks the rules.
 */

/** What a database's statement syntax does differently. */
const DIALECTS = {
    mysql: { hashComment: true, backslashEscape: true, dollarQuote: false, qQuote: false },
    clickhouse: { hashComment: true, backslashEscape: true, dollarQuote: false, qQuote: false },
    postgres: { hashComment: false, backslashEscape: false, dollarQuote: true, qQuote: false },
    oracle: { hashComment: false, backslashEscape: false, dollarQuote: false, qQuote: true },
    cassandra: { hashComment: false, backslashEscape: false, dollarQuote: true, qQuote: false, batch: true },
    sqlserver: { hashComment: false, backslashEscape: false, dollarQuote: false, qQuote: false },
    generic: { hashComment: false, backslashEscape: false, dollarQuote: false, qQuote: false },
};

/** Which rule set a database type uses. Unknown types get the conservative one. */
export function dialectOf(databaseType) {
    switch (databaseType) {
        case "MySQL":
        case "TDengine":
            return DIALECTS.mysql;
        case "ClickHouse":
            return DIALECTS.clickhouse;
        case "PostgreSQL":
            return DIALECTS.postgres;
        case "Oracle":
            return DIALECTS.oracle;
        case "Cassandra":
            return DIALECTS.cassandra;
        case "SqlServer":
            return DIALECTS.sqlserver;
        default:
            return DIALECTS.generic;
    }
}

/** True while a CQL batch has been opened and not yet applied. */
function isOpenBatch(text) {
    return /^\s*begin\s+(unlogged\s+|counter\s+)?batch\b/i.test(text) && !/apply\s+batch\s*$/i.test(text.trim());
}

/**
 * Split a script into statements.
 * @param {string} sql the script
 * @param {string} [databaseType] the database it is meant for, e.g. "MySQL"
 * @returns {string[]}
 */
export function splitStatements(sql, databaseType) {
    const rules = dialectOf(databaseType);
    const statements = [];
    let current = "";
    let index = 0;

    const push = () => {
        const statement = current.trim();
        current = "";
        if (statement && !isOnlyComments(statement)) {
            statements.push(statement);
        }
    };

    while (index < sql.length) {
        const char = sql[index];
        const next = sql[index + 1];

        // a MySQL line comment: everything to the end of the line
        if (rules.hashComment && char === "#") {
            while (index < sql.length && sql[index] !== "\n") current += sql[index++];
            continue;
        }

        if (char === "/" && next === "/") {
            while (index < sql.length && sql[index] !== "\n") current += sql[index++];
            continue;
        }

        if (char === "-" && next === "-") {
            while (index < sql.length && sql[index] !== "\n") current += sql[index++];
            continue;
        }

        if (char === "/" && next === "*") {
            current += char + next;
            index += 2;
            while (index < sql.length && !(sql[index] === "*" && sql[index + 1] === "/")) {
                current += sql[index++];
            }
            if (index < sql.length) {
                current += "*/";
                index += 2;
            }
            continue;
        }

        // PostgreSQL and Cassandra wrap a body in $tag$ ... $tag$, and the tag may be empty
        if (rules.dollarQuote && char === "$") {
            const tag = dollarTagAt(sql, index);
            if (tag) {
                current += tag;
                index += tag.length;
                while (index < sql.length && !sql.startsWith(tag, index)) {
                    current += sql[index++];
                }
                if (index < sql.length) {
                    current += tag;
                    index += tag.length;
                }
                continue;
            }
        }

        // Oracle's alternative quoting: q'[ ... ]' keeps a quote inside the text
        if (rules.qQuote && (char === "q" || char === "Q") && next === "'") {
            const close = { "[": "]", "{": "}", "(": ")", "<": ">" }[sql[index + 2]] || sql[index + 2];
            current += char + "'" + (sql[index + 2] || "");
            index += 3;
            while (index < sql.length) {
                const inner = sql[index];
                current += inner;
                index++;
                if (inner === close && sql[index] === "'") {
                    current += "'";
                    index++;
                    break;
                }
            }
            continue;
        }

        if (char === "'" || char === '"' || char === "`") {
            const quote = char;
            // PostgreSQL escapes a backslash only in E'...'
            const escapePrefix = /[eE]/.test(sql[index - 1] || "") && !/\w/.test(sql[index - 2] || "");
            const backslash = quote === "'" && (rules.backslashEscape || escapePrefix);
            current += char;
            index++;
            while (index < sql.length) {
                const inner = sql[index];
                if (backslash && inner === "\\") {
                    current += inner;
                    index++;
                    if (index < sql.length) {
                        current += sql[index++];
                    }
                    continue;
                }
                current += inner;
                if (inner === quote) {
                    // a doubled quote is an escaped quote, not the end of the literal
                    if (sql[index + 1] === quote) {
                        current += sql[index + 1];
                        index += 2;
                        continue;
                    }
                    index++;
                    break;
                }
                index++;
            }
            continue;
        }

        if (char === "[") {
            current += char;
            index++;
            while (index < sql.length) {
                current += sql[index];
                if (sql[index] === "]") {
                    index++;
                    break;
                }
                index++;
            }
            continue;
        }

        if (char === ";") {
            // a trigger body holds statements of its own: it ends only after END
            if (isTrigger(current) && !/\bend\s*$/i.test(current)) {
                current += char;
                index++;
                continue;
            }
            // a CQL batch is one statement: BEGIN BATCH ... APPLY BATCH holds semicolons
            if (rules.batch && isOpenBatch(current)) {
                current += char;
                index++;
                continue;
            }
            push();
            index++;
            continue;
        }

        current += char;
        index++;
    }

    push();
    return statements;
}

/** The `$tag$` opening a dollar-quoted body at this position, or null. */
function dollarTagAt(sql, index) {
    const match = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(sql.slice(index));
    return match ? match[0] : null;
}

/** True when the statement is a CREATE TRIGGER, whose body may contain semicolons. */
function isTrigger(text) {
    return /^\s*create\s+(?:temp\s+|temporary\s+)?trigger\b/i.test(text);
}

/** True when the text holds nothing but whitespace and comments. */
export function isOnlyComments(text) {
    const stripped = text
        .replace(/--[^\n]*/g, " ")
        .replace(/\/\/[^\n]*/g, " ")
        .replace(/#[^\n]*/g, " ")
        .replace(/\/\*[\s\S]*?\*\//g, " ");
    return stripped.trim().length === 0;
}
