import { definition } from './definition';
import { SqliTeDialect } from '@/service/dialect/sqliteDialect';
import { DatabaseType } from '@/common/constants';
import { Node } from '@/model/interface/node';
import { SchemaDumpOptions } from './interfaces/Options';

interface ShowCreateView {
    'Create View': string;
}


export async function getViewDump(node: Node, sessionId: string, options: Required<SchemaDumpOptions>, views: Array<string>): Promise<string> {

    const output: string[] = [];
    for (const view of views) {
        const statement = node.dialect!.showViewSource(node.schema, view);
        const [res] = await node.execute<ShowCreateView[]>(statement, sessionId);
        if (node.dbType === DatabaseType.SQLITE) {
            const source = definition(res?.['Create View'], view);
            const drop = options.view.createOrReplace ? `DROP VIEW IF EXISTS ${SqliTeDialect.identifier(view)};\n` : '';
            output.push(`${drop}${source};`);
            continue;
        }
        let schema = definition(res?.['Create View'], view);
        if (!options.engine) {
            schema = schema.replace(/ENGINE\s*=\s*\w+ /, '');
        }
        if (options.view.createOrReplace && node.dbType === DatabaseType.MYSQL) {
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
        output.push(`${schema};`);
    }
    return output.join("\n\n");
}