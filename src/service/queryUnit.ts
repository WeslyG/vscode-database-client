"use strict";
import { sessionKey } from "@/service/sessionKey";
import * as vscode from "vscode";
import { CodeCommand, MessageType } from "../common/constants"
import { Console } from "../common/Console"
import { FileManager, FileModel } from "../common/filesManager"
import { Node } from "../model/interface/node"
import { QueryPage } from "./result/query"
import { DataResponse, DMLResponse, ErrorResponse, MessageResponse, RunResponse } from "./result/queryResponse"
import { ConnectionManager } from "./connectionManager"
import { DelimiterHolder } from "./common/delimiterHolder"
import { splitStatements } from "@/common/sqlStatements"
import { describeQueryError } from "@/common/errorHints"
import { Progress } from "@/common/progress"
import { isEsWrite } from "@/model/es/esRequest"

import { NodeUtil } from "@/model/nodeUtil"
import { Trans } from "@/common/trans"
import { withTimeout } from "./connect/connectSupport"
import { CommitRejected, IConnection, transactionReply } from "./connect/connection"
import { QueryRunner, QueryRunOptions } from "./connect/queryRunner"
import { affectedRowsOf } from "./result/writeAnswer"
import { FieldInfo } from "@/common/typeDef"
import { Util } from "@/common/util"
import { SQLParser } from "@/provider/parser/sqlParser"
export class QueryUnit {

    /** "name / database" for a notification line: a host alone is hard to place. */
    public static connectionLabel(node: { name?: string; database?: string; host?: string }): string {
        const name = node?.name || node?.host || "";
        return node?.database ? `${name} / ${node.database}` : name;
    }

    /** One-line form of a statement for the log, without dumping a whole script. */
    private static preview(sql: string, limit = 300): string {
        const oneLine = String(sql || "").replace(/\s+/g, " ").trim();
        return oneLine.length > limit ? `${oneLine.slice(0, limit)}…` : oneLine;
    }

    public static queryPromise<T>(connection: IConnection, sql: string, showError = true, values?: unknown[], options: QueryRunOptions = {}): Promise<QueryResult<T>> {
        return QueryRunner.run<T>(connection, sql, { ...options, values }).catch((error: Error) => {
            if (showError) {
                Console.error(`Execute sql fail : ${QueryUnit.preview(sql)}`);
                Console.error(error);
            }
            throw error;
        });
    }

    public static async runQuery(sql: string, connectionNode: Node | null, queryOption: QueryOption = {}): Promise<void> {

        if (!connectionNode) {
            vscode.window.showErrorMessage(vscode.l10n.t("No active database connection."))
            return;
        }

        Trans.begin()
        connectionNode = NodeUtil.of(connectionNode)
        if (queryOption.split == null)
            queryOption.split = (sql == null);

        if (!sql) {
            sql = this.getSqlFromEditor(connectionNode, queryOption.runAll);
            queryOption.recordHistory = true;
        }
        if (!sql) {
            vscode.window.showErrorMessage(vscode.l10n.t("No statement to run."))
            return;
        }

        sql = sql.replace(/^\s*--.+/igm, '').trim();

        const parseResult = DelimiterHolder.parseBatch(sql, connectionNode.getConnectId())
        sql = parseResult.sql
        if (!sql && parseResult.replace) {
            QueryPage.send({ connection: connectionNode, type: MessageType.MESSAGE, queryOption,
                res: { message: vscode.l10n.t(`change delimiter success`), success: true } as MessageResponse });
            return;
        }

        let sqlList2 = [''];
        let viewId = new Date().getTime();
        if (!queryOption.viewId) {
            // a plain split on ';' cuts a literal in half: select ';' became three
            // statements, and every one of them failed. The splitter knows the syntax.
            let sqlList = splitStatements(sql, connectionNode.dbType);
            sqlList.forEach(element => {
                if (element != '') {
                    if (sql.match(/select/i)) {
                        sqlList2.push(element + ";");
                    } else {
                        sqlList2[0] = sqlList2[0] + element + ";\n";
                    }
                }
            });
        } else {
            sqlList2 = [sql];
        }
        sqlList2.forEach(async (sql, sqlIndex) => {
            if (sql != '') {
                let queryOptionCrt: QueryOption = {...queryOption};
                if (!queryOptionCrt.viewId) {
                    if(sqlIndex == 0
                        || (sqlList2[0] == '' && sqlIndex == 1)
                    ) {
                        queryOptionCrt.viewId = 'Query'
                    } else {
                        queryOptionCrt.viewId = String(viewId + sqlIndex);
                    }
                }
                QueryPage.send({connection: connectionNode, type: MessageType.RUN, queryOption: queryOptionCrt, res: { sql } as RunResponse });

                let executeTime = new Date().getTime();
                try {
                    const connectionKey = sessionKey(connectionNode);
                    const label = QueryUnit.connectionLabel(connectionNode);
                    // connecting can take five tries when the user insists, and a statement can
                    // hang: both are shown on the right, with a button that stops the waiting.
                    // Nothing here used to be visible at all - the panel just sat there.
                    let cancelConnecting: (() => void) | undefined;
                    const outcome = await Progress.run(
                        vscode.l10n.t("Running query on {0}", label),
                        async (report) => {
                            report.report(vscode.l10n.t("Connecting to {0}…", label));
                            const connecting = ConnectionManager.getConnection(connectionNode, { force: true });
                            // the losing side of the race must not surface as an unhandled rejection
                            connecting.catch(() => undefined);
                            let cancelled: (error: Error) => void = () => undefined;
                            const stopWaiting = new Promise<never>((_, reject) => {
                                cancelled = (error: Error) => reject(error);
                            });
                            cancelConnecting = () => cancelled(new Error("Cancelled by the user"));
                            const connection = await Promise.race([connecting, stopWaiting]);
                            report.report(vscode.l10n.t("Running the statement…"));
                            return QueryRunner.run(connection, sql, { connectionKey, userInitiated: true });
                        },
                        {
                            delayMs: 500,
                            cancellable: true,
                            onCancel: () => {
                                QueryRunner.cancel(connectionKey);
                                cancelConnecting?.();
                            },
                        },
                    );
                    let data = outcome.rows;
                    let fields = outcome.fields;
                    const total = outcome.total;
                    {
                        let costTime = new Date().getTime() - executeTime;
                        if (queryOption.recordHistory) {
                            vscode.commands.executeCommand(CodeCommand.RecordHistory, sql, costTime);
                        }

                        if (sql.match(/(create|drop|alter)\s+(table|prcedure|FUNCTION|VIEW)/i)) {
                            vscode.commands.executeCommand(CodeCommand.Refresh);
                        }

                        const affectedRows = affectedRowsOf(data);
                        // zero is a row count too: a write that matched nothing has to say so, and
                        // the grid has to reload
                        if (affectedRows !== undefined) {
                            QueryPage.send({ connection: connectionNode, type: MessageType.DML, queryOption: queryOptionCrt,
                                    res: { sql, costTime, affectedRows } as DMLResponse });
                            return;
                        }

                        // query result
                        if (Array.isArray(fields)) {
                            const isQuery = fields[0] != null && fields[0].name != undefined;
                            const isMongoEmptyQuery = fields.length == 0 && sql.match(/\.collection\b/i);
                            if (isQuery || isMongoEmptyQuery) {
                                QueryPage.send({ connection: connectionNode, type: MessageType.DATA, queryOption: queryOptionCrt,
                                    res: { sql, costTime, data, fields, total } as DataResponse });
                                return;
                            }
                        }

                        if (Array.isArray(data)) {
                            // mysql procedrue call result
                            const lastEle = data[data.length - 1]
                            if (data.length > 2 && Util.is(lastEle, 'ResultSetHeader') && Util.is(data[0], 'TextRow')) {
                                data = data[data.length - 2]
                                fields = fields![fields!.length - 2] as unknown as FieldInfo[]
                                QueryPage.send({ connection: connectionNode, type: MessageType.DATA, queryOption: queryOptionCrt,
                                    res: { sql, costTime, data, fields, total } as DataResponse });
                                return;
                            }
                        }

                        QueryPage.send({ connection: connectionNode, type: MessageType.MESSAGE_BLOCK, queryOption: queryOptionCrt,
                            // a document write has no "insert" in it: POST /index/_doc and
                            // DELETE /index/_doc/id are writes too, and the grid has to reload
                            res: { sql, costTime, isInsert: sql.match(/\binsert\b/i) != null || isEsWrite(sql) } as DMLResponse });

                    }
                } catch (error) {
                    // the connection could not be reached: the grid says why, instead of the
                    // statement looking as if it ran
                    QueryPage.send({
                        connection: connectionNode,
                        type: MessageType.ERROR,
                        queryOption: queryOptionCrt,
                        res: { sql, message: describeQueryError(error, connectionNode) } as ErrorResponse,
                    });
                }
            }
        });
    }
    public static runBatch(connection: IConnection, sqlList: string[]) {
        return this.runStatements(connection, sqlList.map(sql => ({ sql })));
    }

    /** A batch is exclusive even on adapters without atomic transactions. */
    public static runStatements(connection: IConnection, statements: Array<{ sql: string, values?: unknown[] }>): Promise<true> {
        return QueryRunner.exclusive<true>(connection, async run => {
            const timeout = QueryRunner.timeoutMs();
            const wait = (reply: void | Promise<void>, verb: string) => {
                const pending = QueryRunner.waitForReply(connection, reply);
                return timeout ? withTimeout(pending, timeout, verb) : pending;
            };
            try {
                await wait(transactionReply(done => connection.beginTransaction(done)), "BEGIN");
            } catch (error) {
                if (QueryRunner.isLostSession(error) || connection.dead || /did not answer within/.test(String(error))) {
                    QueryRunner.drop(connection);
                }
                throw error;
            }

            let committing = false;
            try {
                for (const statement of statements) {
                    const sql = statement?.sql?.trim();
                    if (sql) await run(sql, statement.values);
                }
                QueryRunner.ensureAvailable(connection);
                committing = true;
                await wait(connection.commit(), "COMMIT");
                return true;
            } catch (error) {
                if (committing && !this.commitRejected(error)) {
                    // The server may already have committed. Never replay or send
                    // another statement on a connection with an unknown outcome.
                    QueryRunner.drop(connection);
                    const advice = vscode.l10n.t("Commit outcome unknown. Verify the data before saving again.");
                    throw new Error(`${advice} ${error instanceof Error ? error.message : String(error)}`);
                }
                try {
                    QueryRunner.ensureAvailable(connection);
                    await wait(connection.rollback(), "ROLLBACK");
                } catch {
                    // Preserve the statement or constraint error for the user.
                    QueryRunner.drop(connection);
                }
                throw error;
            }
        });
    }

    private static commitRejected(error: unknown): boolean {
        // A constraint violation or explicit transaction rollback is definitive.
        // SQLSTATE 40003 (statement completion unknown) is deliberately excluded.
        if (error instanceof CommitRejected) return true;
        const driver = error as { code?: string, sqlState?: string, errorNum?: number };
        const state = driver?.sqlState ?? driver?.code ?? "";
        return state === "ERR_SQLITE_ERROR" || driver?.errorNum === 2091
            || /^(23[0-9A-Z]{3}|40001|40002|40P01)$/.test(state);
    }

    private static getSqlFromEditor(connectionNode: Node, runAll?: boolean): string {
        if (!vscode.window.activeTextEditor) {
            throw new Error(vscode.l10n.t("No SQL file selected!"));

        }
        const editor = vscode.window.activeTextEditor;
        if (runAll) {
            return editor.document.getText()
        }

        const selection = editor.selection;
        if (!selection.isEmpty) {
            return editor.document.getText(selection);
        }

        return SQLParser.parseBlockSingle(editor.document, editor.selection.active)?.sql
    }

    public static async showSQLTextDocument(node: Node, sql: string, template = "template.sql", fileMode: FileModel = FileModel.WRITE): Promise<vscode.TextEditor> {

        const document = await vscode.workspace.openTextDocument(await FileManager.record(`${node.uid}/${template}`, sql, fileMode));
        return await vscode.window.showTextDocument(document);
    }

}

export interface QueryResult<T> {
    rows: T;
    /** undefined for statements that do not return a result set */
    fields?: FieldInfo[];
    total?: number;
}

export interface QueryOption {
    viewId?: string;
    /**
     * Open in the shared preview tab instead of a tab of its own: the next query replaces
     * it, until the user pins the tab or runs something else from inside the panel.
     */
    preview?: boolean;
    split?: boolean;
    recordHistory?: boolean;
    viewMode?: 'result' | 'workspace';
    /**
     * runAll if get sql from editor.
     */
    runAll?: boolean;
}
