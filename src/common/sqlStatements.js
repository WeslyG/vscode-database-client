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

/** Scan once. Editor ranges and executable text must agree about every boundary. */
export function parseScript(sql, databaseType, delimiter = ";") {
    const rules = dialectOf(databaseType);
    const mysql = databaseType === "MySQL";
    const statements = [];
    const directives = [];
    let start = 0;
    let code = -1;
    let index = 0;
    let comments = [];
    let first = "";
    let last = "";
    let depth = 0;
    let declaring = false;
    let routine = false;
    let cqlBatch = false;
    let serverBatch = false;
    const push = (end, after) => {
        if (code >= 0) {
            const raw = sql.slice(start, end);
            statements.push({
                sql: raw.trim(), start: start + raw.search(/\S/), code, end: after, comments,
            });
        }
        start = after;
        code = -1;
        comments = [];
        first = "";
        last = "";
        depth = 0;
        routine = declaring = cqlBatch = serverBatch = false;
    };

    while (index < sql.length) {
        const char = sql[index];
        const next = sql[index + 1];
        if (/\s/.test(char)) {
            index++;
            continue;
        }

        // DELIMITER is a line command of the MySQL client. It is never a SQL
        // keyword replacement, and the new separator is literal, even for $$ or //.
        if (mysql && code < 0 && (char === "d" || char === "D") &&
            !sql.slice(sql.lastIndexOf("\n", index - 1) + 1, index).trim()) {
            const directive = /^delimiter[ \t]+(\S+)[ \t]*(?:(?:--|#)[^\r\n]*)?(?=\r?\n|$)/i.exec(sql.slice(index));
            if (directive) {
                delimiter = directive[1];
                const lineStart = sql.lastIndexOf("\n", index - 1) + 1;
                directives.push({ start: lineStart, end: index + directive[0].length, delimiter });
                index += directive[0].length;
                push(index, index);
                continue;
            }
        }

        // Check before line comments: // and ## are common routine separators.
        if (sql.startsWith(delimiter, index)) {
            const keep = delimiter === ";" && (declaring || depth > 0 || serverBatch || cqlBatch);
            if (!keep) {
                const after = index + delimiter.length;
                push(rules.qQuote && routine ? after : index, after);
            }
            index += delimiter.length;
            continue;
        }

        const line = (rules.hashComment && char === "#") ||
            (char === "-" && next === "-" && (!mysql || /\s/.test(sql[index + 2] || " "))) ||
            (char === "/" && next === "/" && (rules.batch || rules === DIALECTS.generic));
        if (line || (char === "/" && next === "*")) {
            const from = index;
            if (line) {
                while (index < sql.length && sql[index] !== "\n") index++;
            } else {
                // MySQL version comments contain executable SQL.
                if (mysql && sql[index + 2] === "!" && code < 0) code = index;
                index += 2;
                let nesting = 1;
                while (index < sql.length && nesting) {
                    if (sql.startsWith("*/", index)) {
                        nesting--;
                        index += 2;
                    } else if ((rules === DIALECTS.postgres || rules === DIALECTS.sqlserver) && sql.startsWith("/*", index)) {
                        nesting++;
                        index += 2;
                    } else index++;
                }
            }
            comments.push({ start: from, end: index });
            continue;
        }

        if (code < 0) code = index;
        if (rules.dollarQuote && char === "$" && !/[\w$]/.test(sql[index - 1] || "")) {
            const tag = /^\$(?:[A-Za-z_]\w*)?\$/.exec(sql.slice(index))?.[0];
            if (tag) {
                const close = sql.indexOf(tag, index + tag.length);
                index = close < 0 ? sql.length : close + tag.length;
                continue;
            }
        }

        if (rules.qQuote && (char === "q" || char === "Q") && next === "'") {
            const close = { "[": "]", "{": "}", "(": ")", "<": ">" }[sql[index + 2]] || sql[index + 2];
            const end = sql.indexOf(close + "'", index + 3);
            index = end < 0 ? sql.length : end + 2;
            continue;
        }

        const bracket = char === "[" && (rules === DIALECTS.generic || rules === DIALECTS.sqlserver);
        if (char === "'" || char === '"' || char === "`" || bracket) {
            const quote = bracket ? "]" : char;
            const escapePrefix = rules === DIALECTS.postgres && char === "'" &&
                /[eE]/.test(sql[index - 1] || "") && !/\w/.test(sql[index - 2] || "");
            const backslash = (rules.backslashEscape && (char === "'" || char === '"')) || escapePrefix;
            index++;
            while (index < sql.length) {
                const inner = sql[index++];
                if (backslash && inner === "\\") index++;
                else if (inner === quote) {
                    if (sql[index] !== quote) break;
                    index++;
                }
            }
            continue;
        }

        // Only unquoted keywords affect procedural boundaries. A transaction's
        // BEGIN in SQLite/Postgres is itself a statement, unlike a trigger body.
        if (delimiter === ";" && /[a-z_]/i.test(char)) {
            const from = index++;
            while (index < sql.length && /\w/.test(sql[index])) index++;
            const word = sql.slice(from, index).toUpperCase();
            first ||= word;
            if (rules.batch && first === "BEGIN" && word === "BATCH") cqlBatch = last !== "APPLY";
            if (rules === DIALECTS.sqlserver && (first === "DECLARE" ||
                (first === "BEGIN" && last === "BEGIN" && !/^(TRAN|TRANSACTION)$/.test(word)) ||
                (first === "CREATE" && /^(PROC|PROCEDURE|FUNCTION|TRIGGER)$/.test(word)))) serverBatch = true;
            if ((first === "CREATE" && (word === "TRIGGER" || ((mysql || rules.qQuote) &&
                /^(PROCEDURE|FUNCTION|EVENT)$/.test(word)))) || (rules.qQuote && /^(BEGIN|DECLARE)$/.test(first))) {
                routine = true;
            }
            if (routine) {
                // PL/SQL variable declarations end with semicolons before
                // the first BEGIN opens the executable part of the block.
                if (rules.qQuote && word === "DECLARE") declaring = true;
                if (word === "BEGIN") declaring = false;
                if (word === "BEGIN" || (depth && word === "CASE" && last !== "END")) depth++;
                if (depth && word === "END" && !/^\s+(IF|WHILE|LOOP|REPEAT)\b/i.test(sql.slice(index))) depth--;
            }
            last = word;
            continue;
        }
        index++;
    }
    push(sql.length, sql.length);
    return { statements, directives, delimiter };
}

export function splitStatements(sql, databaseType) {
    return parseScript(sql, databaseType).statements.map(statement => statement.sql);
}

export function isOnlyComments(text) {
    return !parseScript(text, "Cassandra").statements.length;
}
