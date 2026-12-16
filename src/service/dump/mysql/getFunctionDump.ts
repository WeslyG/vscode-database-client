import { definition, dumpIdentifier } from './definition';
import { FunctionDumpOptions } from './interfaces/Options';
import { Node } from '@/model/interface/node';

interface ShowFunctions {
    Name: string;
    sql_mode: string;
    definer: string;
    character_set_client: string;
    coallation_connection: string;
    'Database Collation': string;
}
interface ShowCreateFunction {
    Function: string;
    sql_mode: string;
    'Create Function': string;
    character_set_client: string;
    coallation_connection: string;
    'Database Collation': string;
}

async function getFunctionDump(node: Node, sessionId: string, options: Required<FunctionDumpOptions>, functions: Array<string>): Promise<string> {
    const output: string[] = [];
    for (const fun of functions) {
        const statement = node.dialect!.showFunctionSource(node.schema, fun);
        const [res] = await node.execute<ShowCreateFunction[]>(statement, sessionId);
        let sql = definition(res?.['Create Function'], fun);
        if (!options || !options.definer) {
            sql = sql.replace(/CREATE DEFINER=.+?@.+? /, 'CREATE ');
        }
        if (!options || options.dropIfExist) {
            sql = `DROP Function IF EXISTS ${dumpIdentifier(node.dbType)(res.Function)};\n${sql}`;
        }
        output.push(`${sql};`);
    }
    return output.join("\n\n");
}

export { ShowFunctions, ShowCreateFunction, getFunctionDump };