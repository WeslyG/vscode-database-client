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
import { describeQueryError } from "@/common/errorHints"
import { Progress } from "@/common/progress"
import { isEsWrite } from "@/model/es/esRequest"

import { NodeUtil } from "@/model/nodeUtil"
import { Trans } from "@/common/trans"
import { withTimeout } from "./connect/connectSupport"
import { CommitRejected, IConnection, transactionReply } from "./connect/connection"
import { QueryOutcome, QueryRunner, QueryRunOptions } from "./connect/queryRunner"
import { affectedRowsOf } from "./result/writeAnswer"
import { FieldInfo } from "@/common/typeDef"
import { Util } from "@/common/util"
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

        Trans.begin();
        const node = NodeUtil.of(connectionNode);
        const options = { ...queryOption, split: queryOption.split ?? (sql == null) };
        let cursor: number | undefined;
        if (sql == null) {
            const editor = vscode.window.activeTextEditor;
            if (!editor) throw new Error(vscode.l10n.t("No SQL file selected!"));
            const { document, selection } = editor;
            sql = !options.runAll && !selection.isEmpty ? document.getText(selection) : document.getText();
            if (!options.runAll && selection.isEmpty) cursor = document.offsetAt(selection.active);
            options.recordHistory = true;
        }
        const script = DelimiterHolder.parse(sql, node, cursor);
        const statements = script.statements;
        if (!statements.length) {
            if (script.directives.length) {
                script.applyThrough(sql.length);
                await QueryPage.send({ connection: node, type: MessageType.MESSAGE, queryOption: options,
                    res: { message: vscode.l10n.t("change delimiter success"), success: true } as MessageResponse });
            } else {
                const message = vscode.l10n.t("No statement to run.");
                if (options.viewId) await QueryPage.send({ connection: node, type: MessageType.ERROR, queryOption: options,
                    res: { sql, message } as ErrorResponse });
                else vscode.window.showErrorMessage(message);
            }
            return;
        }

        const connectionKey = sessionKey(node);
        const label = this.connectionLabel(node);
        const controller = new AbortController();
        const runOptions = { connectionKey, userInitiated: true, signal: controller.signal };
        const viewId = Date.now();
        let current = statements[0].sql;
        let target: QueryOption = { ...options, viewId: options.viewId || "Query" };
        let refresh = false;

        // Rendering DATA can itself query metadata on this connection. Order
        // messages without waiting for those reads inside the script barrier.
        let delivery = Promise.resolve();
        const send = (message: Parameters<typeof QueryPage.send>[0]) => {
            delivery = delivery.then(() => QueryPage.send(message)).catch(error => Console.reportError(error));
        };
        const running = (text: string) => send({ connection: node, type: MessageType.RUN,
            queryOption: target, res: { sql: text } as RunResponse });
        running(options.viewMode === "workspace" ? sql : current);
        try {
            await Progress.run(vscode.l10n.t("Running query on {0}", label), report =>
                QueryRunner.cancellableScript(connectionKey, controller, async () => {
                    report.report(vscode.l10n.t("Connecting to {0}…", label));
                    const connection = await ConnectionManager.getConnection(node, { force: true });
                    controller.signal.throwIfAborted();
                    report.report(vscode.l10n.t("Running the statement…"));

                    // Reserve one physical session without adding any transaction
                    // verbs. BEGIN, COMMIT and ROLLBACK belong exclusively to the user.
                    await QueryRunner.exclusive(connection, async run => {
                        for (const [index, statement] of statements.entries()) {
                            controller.signal.throwIfAborted();
                            script.applyThrough(statement.start);
                            current = statement.sql;
                            if (index && !options.viewId) {
                                target = { ...options, viewId: String(viewId + index) };
                                running(current);
                            }
                            const started = Date.now();
                            const outcome = await run(current);
                            const costTime = Date.now() - started;
                            if (options.recordHistory) {
                                void vscode.commands.executeCommand(CodeCommand.RecordHistory, current, costTime);
                            }
                            refresh ||= /\b(create|drop|alter)\s+(table|procedure|function|view)\b/i.test(current);
                            // A workspace or an existing result has only one grid.
                            if (!options.viewId || index === statements.length - 1) {
                                send({ connection: node, queryOption: target, ...this.result(current, outcome, costTime) });
                            }
                        }
                        controller.signal.throwIfAborted();
                        script.applyThrough(sql.length);
                    }, runOptions);
                }), {
                delayMs: 500,
                cancellable: true,
                onCancel: () => controller.abort(new Error("Cancelled by the user")),
            });
        } catch (error) {
            send({ connection: node, type: MessageType.ERROR, queryOption: target,
                res: { sql: current, message: describeQueryError(error, node) } as ErrorResponse });
        }
        if (refresh) void vscode.commands.executeCommand(CodeCommand.Refresh);
        await delivery;
    }

    private static result(sql: string, outcome: QueryOutcome, costTime: number) {
        let { rows: data, fields } = outcome;
        const affectedRows = affectedRowsOf(data);
        if (affectedRows !== undefined) {
            return { type: MessageType.DML, res: { sql, costTime, affectedRows } as DMLResponse };
        }

        // A MySQL procedure returns the row set before its final status packet.
        if (Array.isArray(data) && data.length > 2 && Util.is(data.at(-1), "ResultSetHeader") && Util.is(data[0], "TextRow")) {
            data = data.at(-2);
            fields = fields?.at(-2) as unknown as FieldInfo[];
        }
        if (Array.isArray(fields) && (fields[0]?.name !== undefined || (!fields.length && /\.collection\b/i.test(sql)))) {
            return { type: MessageType.DATA, res: { sql, costTime, data, fields, total: outcome.total } as DataResponse };
        }
        return { type: MessageType.MESSAGE_BLOCK, res: { sql, costTime,
            isInsert: /\binsert\b/i.test(sql) || isEsWrite(sql) } as DMLResponse };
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
