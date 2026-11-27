/**
 * Splitting a script into single statements.
 *
 * Drivers that speak one statement per call (node:sqlite, the Cassandra driver) need the
 * text cut first. The split has to respect strings, quoted identifiers, bracket
 * identifiers, CQL `$$` bodies and comments, otherwise a semicolon inside a literal
 * silently truncates the statement.
 */
function splitStatements(sql) {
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

        if (char === "/" && next === "/") {
            while (index < sql.length && sql[index] !== "\n") current += sql[index++];
            continue;
        }

        if (char === "$" && next === "$") {
            // CQL wraps function bodies in $$ ... $$
            current += char + next;
            index += 2;
            while (index < sql.length && !(sql[index] === "$" && sql[index + 1] === "$")) {
                current += sql[index++];
            }
            if (index < sql.length) {
                current += "$$";
                index += 2;
            }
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

        if (char === "'" || char === '"' || char === "`") {
            const quote = char;
            current += char;
            index++;
            while (index < sql.length) {
                const inner = sql[index];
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

/** True when the statement is a CREATE TRIGGER, whose body may contain semicolons. */
function isTrigger(text) {
    return /^\s*create\s+(?:temp\s+|temporary\s+)?trigger\b/i.test(text);
}

/** True when the text holds nothing but whitespace and comments. */
function isOnlyComments(text) {
    const stripped = text
        .replace(/--[^\n]*/g, " ")
        .replace(/\/\/[^\n]*/g, " ")
        .replace(/\/\*[\s\S]*?\*\//g, " ");
    return stripped.trim().length === 0;
}


module.exports = { splitStatements, isOnlyComments };
