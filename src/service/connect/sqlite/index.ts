import { DatabaseSync, StatementSync } from "node:sqlite";
import { FieldInfo } from "@/common/typeDef";
import { ResultNew } from "./common";

/** Values SQLite hands back: numbers stay numbers, blobs become buffers. */
type Row = Record<string, unknown>;

/**
 * Splits a script into single statements, ignoring semicolons inside strings, quoted
 * identifiers, bracket identifiers and comments. `prepare()` accepts exactly one
 * statement, so the split has to happen here.
 */
export function splitStatements(sql: string): string[] {
    const statements: string[] = [];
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
function isTrigger(text: string): boolean {
    return /^\s*create\s+(?:temp\s+|temporary\s+)?trigger\b/i.test(text);
}

/** True when the text holds nothing but whitespace and comments. */
function isOnlyComments(text: string): boolean {
    const stripped = text
        .replace(/--[^\n]*/g, " ")
        .replace(/\/\*[\s\S]*?\*\//g, " ");
    return stripped.trim().length === 0;
}

/**
 * A SQLite database opened in this process through the module Node ships.
 *
 * There is no server to talk to: the file is the database and this is the engine, so
 * nothing has to be installed on any platform.
 */
export class SQLite {

    public readonly dbPath: string;
    private db?: DatabaseSync;

    constructor(dbPath: string) {
        this.dbPath = dbPath;
    }

    private open(): DatabaseSync {
        if (!this.db) {
            this.db = new DatabaseSync(this.dbPath, { enableForeignKeyConstraints: true });
        }
        return this.db;
    }

    public async query(sql: string, values?: unknown[]): Promise<ResultNew | ResultNew[]> {
        const db = this.open();
        // a bind list belongs to one statement, so there is nothing to split
        const statements = values && values.length ? [sql] : splitStatements(sql);
        const results = statements.map((statement) => this.run(db, statement, values));
        if (results.length === 1) {
            return results[0];
        }
        return results.length ? results : [{ sql, fields: [], rows: [] }];
    }

    private run(db: DatabaseSync, sql: string, values?: unknown[]): ResultNew {
        const statement: StatementSync = db.prepare(sql);
        const columns = statement.columns();
        const params = (values || []) as never[];
        if (columns.length) {
            const rows = statement.all(...params).map(toPlainRow);
            return {
                sql,
                fields: columns.map((column) => ({ name: column.name }) as FieldInfo),
                rows,
            };
        }
        const info = statement.run(...params);
        return {
            sql,
            fields: [],
            rows: [],
            affectedRows: Number(info.changes),
            lastInsertRowid: Number(info.lastInsertRowid),
        };
    }

    public begin(): void {
        this.open().exec("BEGIN");
    }

    public commit(): void {
        this.open().exec("COMMIT");
    }

    public rollback(): void {
        this.open().exec("ROLLBACK");
    }

    public close(): void {
        if (this.db) {
            this.db.close();
            this.db = undefined;
        }
    }
}

/**
 * JSON has no bigint and no typed arrays, and the rows travel to the webview as JSON:
 * convert blobs to buffers (which the dump path already knows how to escape) and
 * bigints to numbers.
 */
function toPlainRow(row: Row): Row {
    const plain: Row = {};
    for (const key of Object.keys(row)) {
        const value = row[key];
        if (value instanceof Uint8Array) {
            plain[key] = Buffer.from(value);
        } else if (typeof value === "bigint") {
            plain[key] = Number(value);
        } else {
            plain[key] = value;
        }
    }
    return plain;
}

export default SQLite;
