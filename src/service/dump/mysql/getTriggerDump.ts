import { definition, dumpIdentifier } from './definition';
import { SqliTeDialect } from '@/service/dialect/sqliteDialect';
import { DatabaseType } from '@/common/constants';
import { Node } from '@/model/interface/node';
import { TriggerDumpOptions } from './interfaces/Options';

interface ShowTriggers {
    Trigger: string;
    Event: 'INSERT' | 'UPDATE' | 'DELETE';
    Table: string;
    Statement: string;
    Timing: 'BEFORE' | 'AFTER';
    sql_mode: string;
    Definer: string;
    character_set_client: string;
    coallation_connection: string;
    'Database Collation': string;
}
interface ShowCreateTrigger {
    'Create Trigger'?: string;
    Trigger: string;
    sql_mode: string;
    'SQL Original Statement': string;
    character_set_client: string;
    coallation_connection: string;
    'Database Collation': string;
}

async function getTriggerDump(node: Node, sessionId: string, options: Required<TriggerDumpOptions>, triggers: Array<string>): Promise<string> {
    const output: string[] = [];
    for (const trigger of triggers) {
        const statement = node.dialect!.showTriggerSource(node.schema, trigger);
        const [res] = await node.execute<ShowCreateTrigger[]>(statement, sessionId);
        if (node.dbType === DatabaseType.SQLITE) {
            const source = definition(res?.['Create Trigger'], trigger);
            const drop = options.dropIfExist ? `DROP TRIGGER IF EXISTS ${SqliTeDialect.identifier(trigger)};\n` : '';
            output.push(`${drop}${source};`);
            continue;
        }
        let sql = definition(res?.['SQL Original Statement'], trigger);
        if (!options.definer) {
            sql = sql.replace(/CREATE DEFINER=.+?@.+? /, 'CREATE ');
        }
        if (options.dropIfExist) {
            if (node.dbType == DatabaseType.PG) {
                sql = `DROP TRIGGER IF EXISTS ${res.Trigger} ${sql.match(/ON \S+/)![0]};\n${sql}`;
            } else {
                sql = `DROP TRIGGER IF EXISTS ${dumpIdentifier(node.dbType)(res.Trigger)};\n${sql}`;
            }
        }
        output.push(`${sql};`);
    }
    return output.join("\n\n");
}

export { ShowTriggers, ShowCreateTrigger, getTriggerDump };

