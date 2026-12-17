"use strict";
import { sessionKey } from "@/service/sessionKey";
import * as vscode from "vscode";
import { randomUUID } from "crypto";
import { CodeCommand, DatabaseType, MessageType } from "../common/constants"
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
import { IConnection, ScriptOwner } from "./connect/connection"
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

    public static queryPromise<T>(connection: IConnection, sql: string, showError = true, values?: unknown[], options: QueryRunOptions = {}): Promise<QueryResult<T>> {
        return QueryRunner.run<T>(connection, sql, { ...options, values }).catch((error: Error) => {
            if (showError) {
                Console.error(`Query request failed: ${Console.errorCode(error)}`);
            }
            throw error;
        });
    }

    public static async runQuery(sql: string, connectionNode: Node | null, queryOption: QueryOption = {}, panel?: vscode.WebviewPanel): Promise<void> {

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
        const document = options.recordHistory && !options.viewId ? vscode.window.activeTextEditor?.document : undefined;
        const scriptOwner: ScriptOwner = {
            key: panel ?? document ?? options.viewId ?? "", target: connectionKey, signal: controller.signal,
        };
        if (panel?.onDidDispose) scriptOwner.onClose = close => panel.onDidDispose(close);
        else if (document && vscode.workspace.onDidCloseTextDocument) {
            scriptOwner.onClose = close => vscode.workspace.onDidCloseTextDocument(doc => {
                if (doc === document) close();
            });
        }
        // Cover connecting and queuing too. The editor's previous transaction
        // may be gone by the time this script reaches the front of the queue.
        const pending = scriptOwner.onClose?.(() => {
            scriptOwner.closed = true;
            controller.abort();
        });
        const runOptions = { connectionKey, scriptOwner, userInitiated: true, signal: controller.signal };
        const viewId = Date.now();
        let current = statements[0].sql;
        let target: QueryOption = { ...options, viewId: options.viewId || "Query" };
        let refresh = false;

        // Rendering DATA can itself query metadata on this connection. Order
        // messages without waiting for those reads inside the script barrier.
        let delivery = Promise.resolve();
        const send = (message: Parameters<typeof QueryPage.send>[0]) => {
            delivery = delivery.then(() => scriptOwner.closed ? undefined : QueryPage.send(message)).catch(error => Console.reportError(error));
        };
        const running = (text: string) => send({ connection: node, type: MessageType.RUN,
            queryOption: target, res: { sql: text } as RunResponse });
        running(options.viewMode === "workspace" ? sql : current);
        try {
            await Progress.run(vscode.l10n.t("Running query on {0}", label), report =>
                QueryRunner.cancellableScript(scriptOwner, controller, async () => {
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
                logLabel: "query script",
                delayMs: 500,
                cancellable: true,
                onCancel: () => controller.abort(new Error("Cancelled by the user")),
            });
        } catch (error) {
            send({ connection: node, type: MessageType.ERROR, queryOption: target,
                res: { sql: current, message: describeQueryError(error, node) } as ErrorResponse });
        }
        try {
            if (refresh) void vscode.commands.executeCommand(CodeCommand.Refresh);
            await delivery;
        } finally {
            pending?.dispose();
        }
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
            return { type: MessageType.DATA, res: { sql, costTime, data, fields, total: outcome.total, snapshot: outcome.snapshot } as DataResponse };
        }
        return { type: MessageType.MESSAGE_BLOCK, res: { sql, costTime,
            isInsert: /\binsert\b/i.test(sql) || isEsWrite(sql) } as DMLResponse };
    }

    public static runBatch(connection: IConnection, sqlList: string[]) {
        return this.runStatements(connection, sqlList.map(sql => ({ sql })));
    }

    /** A user's BEGIN can outlive a script. A second BEGIN on PostgreSQL
     * would join the existing transaction and on MySQL would commit it. */
    public static async saveGrid(node: Node, statements: Array<{ sql: string, values?: unknown[] }>): Promise<true> {
        // An anonymous in-memory database exists only on its original handle.
        // Both engines reject nested BEGIN before any edit can be sent.
        if ((node.dbType === DatabaseType.SQLITE || node.dbType === DatabaseType.DUCKDB) && node.dbPath === ":memory:") {
            return this.runStatements(await ConnectionManager.getConnection(node), statements);
        }
        const sessionId = randomUUID();
        try {
            const connection = await ConnectionManager.getConnection(node, { sessionId });
            return await this.runStatements(connection, statements);
        } finally {
            ConnectionManager.removeConnection(sessionId);
        }
    }

    /** Grid saves require a real transaction. Editor scripts use their own ordered loop. */
    public static runStatements(connection: IConnection, statements: Array<{ sql: string, values?: unknown[] }>): Promise<true> {
        return connection.withTransaction<true>(async tx => {
            for (const statement of statements) {
                const sql = statement?.sql?.trim();
                if (sql) await QueryRunner.run(tx, sql, { values: statement.values });
            }
            return true;
        });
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
    snapshot?: boolean;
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
