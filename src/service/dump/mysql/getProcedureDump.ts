import { definition, dumpIdentifier } from './definition';
import { Node } from '@/model/interface/node';
import { ProcedureDumpOptions } from './interfaces/Options';

interface ShowProcedures {
    Name: string;
    sql_mode: string;
    definer: string;
    character_set_client: string;
    coallation_connection: string;
    'Database Collation': string;
}
interface ShowCreateProcedure {
    Procedure: string;
    sql_mode: string;
    'Create Procedure': string;
    character_set_client: string;
    coallation_connection: string;
    'Database Collation': string;
}

async function getProcedureDump(node: Node, sessionId: string, options: Required<ProcedureDumpOptions>, procedures: Array<string>): Promise<string> {
    const output: string[] = [];
    for (const procedure of procedures) {
        const statement = node.dialect!.showProcedureSource(node.schema, procedure);
        const [res] = await node.execute<ShowCreateProcedure[]>(statement, sessionId);
        let sql = definition(res?.['Create Procedure'], procedure);
        if (!options || !options.definer) {
            sql = sql.replace(/CREATE DEFINER=.+?@.+? /, 'CREATE ');
        }
        if (!options || options.dropIfExist) {
            sql = `DROP PROCEDURE IF EXISTS ${dumpIdentifier(node.dbType)(res.Procedure)};\n${sql}`;
        }
        output.push(`${sql};`);
    }
    return output.join("\n\n");
}

export { ShowProcedures, ShowCreateProcedure, getProcedureDump };
