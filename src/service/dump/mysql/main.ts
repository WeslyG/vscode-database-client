import { DatabaseType } from '@/common/constants';
import { Node } from '@/model/interface/node';
import { all as merge } from 'deepmerge';
import { ConnectionManager } from '@/service/connectionManager';
import { l10n } from 'vscode';
import { randomUUID } from 'crypto';
import { MysqlDialect } from '@/service/dialect/mysqlDialect';
import { writeDumpFile } from '../dumpFile';
import * as fs from 'fs';
import { getDataDump } from './getDataDump';
import { getFunctionDump } from './getFunctionDump';
import { getProcedureDump } from './getProcedureDump';
import { getTableDump } from './getTableDump';
import { getTriggerDump } from './getTriggerDump';
import { getViewDump } from './getViewDump';
import { HEADER_VARIABLES } from './sessionVariables';
import type {
    CompletedOptions, DumpOptions, Options
} from './interfaces/Options';

export type {
    DumpOptions, Options
};

const defaultOptions: Options = {
    dump: {
        tables: [], viewList: [], procedureList: [], functionList: [], triggerList: [],
        schema: {
            engine: true,
            table: {
                ifNotExist: false,
                dropIfExist: true
            },
            view: {
                createOrReplace: true,
                algorithm: false,
                definer: false,
                sqlSecurity: false,
            },
        },
        data: {
            lockTables: false,
            where: {},
            maxRowsPerInsertStatement: 5000,
        },
        trigger: {
            dropIfExist: true,
            definer: false,
        },
    },
    dumpToFile: null,
};

function isMysql(node: Node) {
    return node.dbType === DatabaseType.MYSQL;
}


export default async function main(inputOptions: Options, node: Node): Promise<void> {

    const options = merge([defaultOptions, inputOptions]) as CompletedOptions;
    const dumpToFile = options.dumpToFile;
    if (!dumpToFile) {
        throw new Error("A destination file is required to dump to");
    }

    const selection = options.dump;
    if (!(selection.tables.length && (selection.schema || selection.data)) &&
        !(selection.schema && selection.viewList.length) &&
        !(selection.trigger && selection.triggerList.length) &&
        !(selection.procedure !== false && selection.procedureList.length) &&
        !(selection.function !== false && selection.functionList.length)) {
        throw new Error(l10n.t("Select at least one object to back up."));
    }

    await writeDumpFile(dumpToFile, async temporary => {
        const sessionId = randomUUID();
        try {
            await writeContents(options, node, sessionId, temporary);
        } finally {
            ConnectionManager.removeConnection(sessionId);
        }
    });
}

async function writeContents(options: CompletedOptions, node: Node, sessionId: string, dumpToFile: string) {
    // write the initial headers
    if (node.schema && isMysql(node)) {
        fs.appendFileSync(dumpToFile, `${HEADER_VARIABLES}\n`);
    }

    if (node.schema && options.dump.withDatabase && isMysql(node)) {
        const schema = MysqlDialect.identifier(node.schema);
        fs.appendFileSync(dumpToFile, `CREATE DATABASE /*!32312 IF NOT EXISTS*/ ${schema} /*!40100 DEFAULT CHARACTER SET utf8mb4 */;
USE ${schema};\n\n`);
    }

    // dump the schema if requested
    if (options.dump.schema !== false) {
        const tableDatas = await getTableDump(node, sessionId, options.dump.schema, options.dump.tables)
        if(tableDatas) fs.appendFileSync(dumpToFile, `${tableDatas}`);
    }

    if (options.dump.schema !== false) {
        const viewDatas = await getViewDump(node, sessionId, options.dump.schema, options.dump.viewList);
        if(viewDatas) fs.appendFileSync(dumpToFile, `\n\n${viewDatas}`);
    }

    if (options.dump.data !== false) {
        await getDataDump(node, sessionId, options.dump.data, options.dump.tables, dumpToFile,);
    }

    if (options.dump.procedure !== false) {
        const predecureDatas = await getProcedureDump(node, sessionId, options.dump.procedure, options.dump.procedureList);
        if(predecureDatas) fs.appendFileSync(dumpToFile, `${predecureDatas}`);
    }

    if (options.dump.function !== false) {
        const functionDatas = await getFunctionDump(node, sessionId, options.dump.function, options.dump.functionList);
        if(functionDatas) fs.appendFileSync(dumpToFile, `\n\n${functionDatas}`);
    }

    if (options.dump.trigger !== false) {
        const triggerDatas = await getTriggerDump(node, sessionId, options.dump.trigger, options.dump.triggerList);
        if(triggerDatas) fs.appendFileSync(dumpToFile, `\n\n${triggerDatas}`);
    }

}

// a hacky way to make the package work with both require and ES modules
const mainModule = main as typeof main & { default?: typeof main };
mainModule.default = main;
