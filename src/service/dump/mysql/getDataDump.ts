import { DatabaseType } from '@/common/constants';
import { Node } from '@/model/interface/node';
import { IConnection, Row } from '@/service/connect/connection';
import { QueryRunner } from '@/service/connect/queryRunner';
import { ConnectionManager } from '@/service/connectionManager';
import { SqliTeDialect } from '@/service/dialect/sqliteDialect';
import { l10n } from 'vscode';
import { on } from 'events';
import * as fs from 'fs';
import { pipeline } from 'stream/promises';
import { DataDumpOptions } from './interfaces/Options';

async function* inserts(connection: IConnection, node: Node, options: Required<DataDumpOptions>, tables: string[], signal: AbortSignal) {
    const identifier = node.dbType === DatabaseType.SQLITE ? SqliTeDialect.identifier : (name: string) => name;
    for (const table of tables) {
        signal.throwIfAborted();
        const name = identifier(table);
        const filter = Object.prototype.hasOwnProperty.call(options.where, table) && options.where[table];
        const statement = `SELECT * FROM ${name}${filter ? ` WHERE ${filter}` : ''}`;
        // A callback makes mysql2 collect the rows and suppress all result events.
        const query = connection.streamQuery(statement) ?? connection.query(statement);
        if (!query) throw new Error(l10n.t("Could not read rows from {0}.", table));
        // If the output fails first the driver may answer with an error after
        // the iterator has detached. While attached, on() rejects on errors.
        query.on('error', () => {});
        let queue: string[] = [];
        let header = '';
        for await (const [row, last] of on(query, 'result', { close: ['end'], signal }) as AsyncIterable<[Row, unknown]>) {
            if (!header) header = `\nINSERT INTO ${name}(${Object.keys(row).map(identifier).join(',')}) VALUES`;
            queue.push(`(${Object.values(row).map(value => value ?? 'NULL').join(',')})`);
            if (queue.length === options.maxRowsPerInsertStatement) {
                yield header + queue.join(',') + ';';
                queue = [];
            }
            // Some collected drivers mark their last row. mysql2 passes a
            // numeric result index, and SQLite emits its own end (even empty).
            if (last === true) break;
        }
        if (queue.length) yield header + queue.join(',') + ';';
    }
}

export async function getDataDump(node: Node, sessionId: string, options: Required<DataDumpOptions>, tables: string[], dumpToFile: string): Promise<void> {
    if (!tables.length) return;
    const connection = await ConnectionManager.getConnection(node, { sessionId });
    await QueryRunner.exclusive(connection, async run => {
        if (options.lockTables) await run('FLUSH TABLES WITH READ LOCK');
        try {
            connection.dumpMode = true;
            const output = fs.createWriteStream(dumpToFile, { flags: 'a' });
            // A failed open can occur while the SELECT is still waiting for its first row.
            const reader = new AbortController();
            output.once('close', () => reader.abort());
            await pipeline(inserts(connection, node, options, tables, reader.signal), output);
        } finally {
            connection.dumpMode = false;
            if (options.lockTables) await run('UNLOCK TABLES');
        }
    });
}
