import { DatabaseType } from '@/common/constants';
import { Node } from '@/model/interface/node';
import { SchemaDumpOptions } from './interfaces/Options';

interface ShowCreateView {
    'Create View': string;
}


export async function getViewDump(node: Node, sessionId: string, options: Required<SchemaDumpOptions>, views: Array<string>): Promise<string> {

    if (views.length == 0) {
        return "";
    }
    const output = views.map(async (view) => {
        try {
            const dialect = node.dialect;
            if (!dialect) { return false; }
            const r = await node.execute<ShowCreateView[]>(dialect.showViewSource(node.schema, view), sessionId)
            const res = r[0]
            let schema = res['Create View']
            if (!options.engine) {
                schema = schema.replace(/ENGINE\s*=\s*\w+ /, '');
            }
            if (options.view.createOrReplace && node.dbType != DatabaseType.PG && node.dbType != DatabaseType.MSSQL) {
                schema = schema.replace(/^CREATE/, 'CREATE OR REPLACE');
            }
            if (!options.view.algorithm) {
                schema = schema.replace(
                    /^CREATE( OR REPLACE)? ALGORITHM[ ]?=[ ]?\w+/,
                    'CREATE$1',
                );
            }
            if (!options.view.definer) {
                schema = schema.replace(
                    /^CREATE( OR REPLACE)?( ALGORITHM[ ]?=[ ]?\w+)? DEFINER[ ]?=[ ]?.+?@.+?( )/,
                    'CREATE$1$2$3',
                );
            }
            if (!options.view.sqlSecurity) {
                schema = schema.replace(
                    /^CREATE( OR REPLACE)?( ALGORITHM[ ]?=[ ]?\w+)?( DEFINER[ ]?=[ ]?.+?@.+)? SQL SECURITY (?:DEFINER|INVOKER)/,
                    'CREATE$1$2$3',
                );
            }
            return `${schema};`;
        } catch (error) {
            return false;
        }
    });

    return (await Promise.all(output)).filter(s => s).join("\n\n");
}