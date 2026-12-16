import { EventEmitter } from "events";
import { IConnection, queryCallback, Row } from "./connection";
import { SqliTeDialect } from "../dialect/sqliteDialect";
import SQLite from "./sqlite";
import * as vscode from "vscode";
import { answerError } from "./connectSupport";
import { SqlNodeOptions } from "@/model/interface/nodeOptions";

export class SqliteConnection extends IConnection {
    private sqlite: SQLite;
    constructor(node: SqlNodeOptions) {
        super()
        this.sqlite = new SQLite(node.dbPath || "");
    }
    query(sql: string, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        if (!callback && values instanceof Function) {
            callback = values as queryCallback;
            values = undefined;
        }
        const event = new EventEmitter()
        this.sqlite.query(sql, Array.isArray(values) ? values : undefined, this.dumpMode && !callback).then(res => {
            if (Array.isArray(res)) {
                callback?.(null, res)
            } else if (res.affectedRows != null && res.fields.length === 0) {
                // a statement that changed rows: the query page reports the count
                callback?.(null, { affectedRows: res.affectedRows, lastInsertRowid: res.lastInsertRowid }, res.fields)
            } else if (callback) {
                callback(null, res.rows, res.fields)
            } else {
                for (const row of res.rows) {
                    event.emit("result", this.convertToDump(row))
                }
                event.emit("end")
            }
        }).catch(err => {
            answerError(event, callback, err)
        })
        return event;
    }
    override convertToDump(row: Row): Row {
        for (const key of Object.keys(row)) {
            row[key] = SqliTeDialect.dumpLiteral(row[key], this.dumpMode);
        }
        return row;
    }
    connect(callback: (err: Error | null) => void): void {
        if(!this.sqlite.dbPath){
            callback(new Error(vscode.l10n.t("Sqlite db path cannot be null!")))
            return;
        }
        callback(null)
        this.connected = true;
    }
    beginTransaction(callback: (err: Error | null) => void): void {
        try {
            this.sqlite.begin()
            callback(null)
        } catch (error) {
            callback(error instanceof Error ? error : new Error(String(error)))
        }
    }
    rollback(): void {
        this.sqlite.rollback()
    }
    commit(): void {
        this.sqlite.commit()
    }
    /**
     * A local file: there is no server to ask, and the open handle is the connection. The base
     * probe (the flag) is the honest answer, so it is not overridden here.
     */

    end(): void {
        this.connected = false;
        this.sqlite.close()
    }

}
