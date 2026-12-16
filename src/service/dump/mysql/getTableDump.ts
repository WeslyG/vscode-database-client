import { DatabaseType } from '@/common/constants'
import { SqliTeDialect } from '@/service/dialect/sqliteDialect'
import { definition } from './definition'
import { Node } from '@/model/interface/node'
import { TableNode } from '@/model/main/tableNode'

import { SchemaDumpOptions } from './interfaces/Options'

export async function getTableDump(node: Node, sessionId: string, options: Required<SchemaDumpOptions>, tables: Array<string>): Promise<string> {
    const createStatements: string[] = [];
    for (const table of tables) {
        const sqlite = node.dbType === DatabaseType.SQLITE;
        const identifier = sqlite ? SqliTeDialect.identifier(table) : table;
        let schema: string;
        if (sqlite || node.dbType === DatabaseType.MYSQL) {
            const sql = node.dialect!.showTableSource(node.schema, table);
            const [row] = await node.execute<Record<string, string>[]>(sql, sessionId);
            schema = definition(row?.['Create Table'], table);
        } else {
            schema = definition(await node.getByRegion<TableNode>(table)!.showSource(false), table);
        }
        if (!options.engine) {
            schema = schema.replace(/ENGINE\s*=\s*\w+ /, '');
        }
        if (options.table.dropIfExist) {
            schema = schema.replace(
                /^CREATE TABLE/,
                () => `DROP TABLE IF EXISTS ${identifier};\nCREATE TABLE`,
            );
        } else if (options.table.ifNotExist) {
            schema = schema.replace(
                /^CREATE TABLE/,
                'CREATE TABLE IF NOT EXISTS',
            );
        }
        createStatements.push(`${schema};`);
    }
    return createStatements.join("\n\n");
}