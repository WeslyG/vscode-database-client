import * as vscode from "vscode";
import { EsConnectionNode } from "@/model/es/model/esConnectionNode";
import { ESIndexNode } from "@/model/es/model/esIndexNode";
import { QueryGroup } from "@/model/query/queryGroup";
import { QueryNode } from "@/model/query/queryNode";
import { ConnectionNode } from "@/model/database/connectionNode";
import { SchemaNode } from "@/model/database/schemaNode";
import { ConnectionManager } from "@/service/connectionManager";
import { QueryOption, QueryUnit } from "@/service/queryUnit";
import type { CommandDefinition } from "./registry";

function run(sql: string | null, options?: QueryOption) {
    const target = ConnectionManager.tryGetConnection();
    if (target) return QueryUnit.runQuery(sql!, target, options);
    return ConnectionManager.resolveQueryFile().then(owner => {
        if (owner === null) return;
        return QueryUnit.runQuery(sql!, owner ?? null, options);
    });
}

/**
 * Running SQL: from the editor, from a code lens, and the saved query nodes in the tree.
 */
export function queryCommands(): CommandDefinition {
    return {
        // runQuery() reads the SQL from the editor when the argument is nullish, but its
        // signature only admits string: null is passed through deliberately
        'dbclient.runQuery': (sql: string | null) => {
            if (typeof sql != 'string') {
                sql = null;
            }
            return run(sql);
        },
        'dbclient.runAllQuery': () => {
            return run(null, { runAll: true });
        },
        'dbclient.query.switch': async (databaseOrConnectionNode: SchemaNode | ConnectionNode | EsConnectionNode | ESIndexNode) => {
            if (databaseOrConnectionNode) {
                await databaseOrConnectionNode.newQuery();
            } else {
                vscode.workspace.openTextDocument({ language: 'sql' }).then(async (doc) => {
                    vscode.window.showTextDocument(doc);
                });
            }
        },
        'dbclient.query.run': (queryNode: QueryNode) => {
            return queryNode.run();
        },
        'dbclient.query.open': (queryNode: QueryNode) => {
            return queryNode.open();
        },
        'dbclient.query.add': (queryGroup: QueryGroup) => {
            return queryGroup.add();
        },
        'dbclient.query.rename': (queryNode: QueryNode) => {
            return queryNode.rename();
        },
        'dbclient.codeLens.run': (sql: string) => {
            return run(sql, {
                split: true,
                recordHistory: true
            });
        },
    };
}
