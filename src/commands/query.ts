import * as vscode from "vscode";
import { EsConnectionNode } from "@/model/es/model/esConnectionNode";
import { ESIndexNode } from "@/model/es/model/esIndexNode";
import { QueryGroup } from "@/model/query/queryGroup";
import { QueryNode } from "@/model/query/queryNode";
import { ConnectionNode } from "@/model/database/connectionNode";
import { SchemaNode } from "@/model/database/schemaNode";
import { ConnectionManager } from "@/service/connectionManager";
import { QueryUnit } from "@/service/queryUnit";
import type { CommandDefinition } from "./registry";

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
            return QueryUnit.runQuery(sql!, ConnectionManager.tryGetConnection());
        },
        'dbclient.runAllQuery': () => {
            return QueryUnit.runQuery(null!, ConnectionManager.tryGetConnection(), { runAll: true });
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
            queryNode.open();
        },
        'dbclient.query.add': (queryGroup: QueryGroup) => {
            queryGroup.add();
        },
        'dbclient.query.rename': (queryNode: QueryNode) => {
            queryNode.rename();
        },
        'dbclient.codeLens.run': (sql: string) => {
            return QueryUnit.runQuery(sql, ConnectionManager.tryGetConnection(), {
                split: true,
                recordHistory: true
            });
        },
    };
}
