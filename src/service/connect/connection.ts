import { EventEmitter } from "events";
import { FieldInfo } from "@/common/typeDef";
import * as sqlstring from 'sqlstring';

/**
 * One driver row: column name to value. The value type is unknown on purpose --
 * each driver decides what a cell holds, and the display code narrows it.
 */
export type Row = Record<string, unknown>;

export abstract class IConnection {
    public dumpMode: boolean = false;
    public dead: boolean = false;
    abstract query(sql: string, callback?: queryCallback): void | EventEmitter;
    abstract query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    abstract connect(callback: (err: Error | null) => void): void;
    abstract beginTransaction(callback: (err: Error | null) => void): void;
    abstract rollback(): void;
    abstract commit(): void;
    abstract end(): void;
    abstract isAlive(): boolean;
    convertToDump(row: Row): Row {
        for (const key in row) {
            const element = row[key];
            if (!element) {
                row[key] = 'NULL'
            } else {
                row[key] = sqlstring.escape(element)
            }
        }
        return row;
    }
}


/**
 * fieldInfo, need name/orgTable
 *
 * `results` is a row list for SELECT and a driver-specific object (affectedRows,
 * ...) for DML: `unknown` here, narrowed by each caller that knows what it asked.
 */
export type queryCallback = (err: Error | null, results?: unknown, fields?: FieldInfo[], total?: number) => void;


