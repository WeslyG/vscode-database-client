import { Node } from "@/model/interface/node";
import { EventEmitter } from "events";
import { IConnection, queryCallback } from "./connection";
import SQLite from "./sqlite";
import * as vscode from "vscode";

export class SqliteConnection extends IConnection {
    private sqlite: SQLite;
    private conneted!: boolean;
    constructor(node: Node) {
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
        this.sqlite.query(sql, Array.isArray(values) ? values : undefined).then(res => {
            if (Array.isArray(res)) {
                callback?.(null, res)
            } else if (res.affectedRows != null && res.fields.length === 0) {
                // a statement that changed rows: the query page reports the count
                callback?.(null, { affectedRows: res.affectedRows, lastInsertRowid: res.lastInsertRowid }, res.fields)
            } else if (callback) {
                callback(null, res.rows, res.fields)
            } else {
                for (let i = 1; i <= res.rows.length; i++) {
                    const row = res.rows[i - 1];
                    event.emit("result", this.convertToDump(row), res.rows.length == i)
                }
            }
        }).catch(err => {
            // An "error" event with no listener throws ERR_UNHANDLED_ERROR and takes
            // the whole extension host down, so only emit it on the streaming path,
            // where the caller has subscribed.
            if (callback) {
                callback(err instanceof Error ? err : new Error(String(err)))
                return
            }
            event.emit("error", err instanceof Error ? err.message : String(err))
        })
        return event;
    }
    connect(callback: (err: Error | null) => void): void {
        if(!this.sqlite.dbPath){
            callback(new Error(vscode.l10n.t("Sqlite db path cannot be null!")))
            return;
        }
        callback(null)
        this.conneted = true;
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
    end(): void {
        this.conneted = false;
        this.sqlite.close()
    }
    isAlive(): boolean {
        return this.conneted;
    }

}
