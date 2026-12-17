import { Console } from '@/common/Console';
import { DatabaseType } from '@/common/constants';
import { Node } from '@/model/interface/node';
import { IConnection, Row } from '@/service/connect/connection';
import { QueryRunner } from '@/service/connect/queryRunner';
import { ConnectionManager } from '@/service/connectionManager';
import { MysqlDialect } from '@/service/dialect/mysqlDialect';
import { SqliTeDialect } from '@/service/dialect/sqliteDialect';
import { l10n } from 'vscode';
import { on } from 'events';
import * as fs from 'fs';
import { pipeline } from 'stream/promises';
import { dumpIdentifier } from './definition';
import { DataDumpOptions } from './interfaces/Options';

interface TableSelection {
    table: string;
    columns: string;
}

async function* inserts(connection: IConnection, node: Node, options: Required<DataDumpOptions>, tables: TableSelection[], signal: AbortSignal) {
    const identifier = dumpIdentifier(node.dbType);
    for (const { table, columns } of tables) {
        signal.throwIfAborted();
        const name = identifier(table);
        const filter = Object.prototype.hasOwnProperty.call(options.where, table) && options.where[table];
        const statement = `SELECT ${columns} FROM ${name}${filter ? ` WHERE ${filter}` : ''}`;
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
        const selections: TableSelection[] = [];
        for (const table of tables) {
            let columns = '*';
            if (node.dbType === DatabaseType.SQLITE) {
                const { rows } = await run(SqliTeDialect.dumpColumns(table));
                const writable = rows as { name: string }[];
                if (!writable.length) throw new Error(l10n.t("Could not read rows from {0}.", table));
                columns = writable.map(column => SqliTeDialect.identifier(column.name)).join(',');
            } else if (node.dbType === DatabaseType.MYSQL) {
                // SELECT * omits invisible columns and includes computed values.
                // DEFAULT_GENERATED marks a writable column with a default expression.
                const { rows } = await run(MysqlDialect.dumpColumns(table));
                const writable = (rows as { Field: string; Extra: string }[])
                    .filter(column => !/\b(?:STORED|VIRTUAL|PERSISTENT) GENERATED\b/i.test(column.Extra));
                if (!writable.length) throw new Error(l10n.t("Could not read rows from {0}.", table));
                columns = writable.map(column => MysqlDialect.identifier(column.Field)).join(',');
            }
            selections.push({ table, columns });
        }
        if (options.lockTables) await run('FLUSH TABLES WITH READ LOCK');
        let written = false;
        try {
            connection.dumpMode = true;
            const output = fs.createWriteStream(dumpToFile, { flags: 'a' });
            const reader = new AbortController();
            // A failed SELECT can reject pipeline before the writer even opens.
            // Wait for close itself, including when an error precedes it.
            const closed = new Promise<void>(resolve => output.once('close', () => {
                reader.abort();
                resolve();
            }));
            try {
                await pipeline(inserts(connection, node, options, selections, reader.signal), output);
                written = true;
            } finally {
                output.destroy();
                await closed;
            }
        } finally {
            connection.dumpMode = false;
            if (options.lockTables) {
                const unlock = run('UNLOCK TABLES');
                // Report an unlock failure unless the dump already failed.
                if (written) await unlock;
                else await unlock.catch(() => Console.error("Could not release table locks after a failed dump."));
            }
        }
    });
}
