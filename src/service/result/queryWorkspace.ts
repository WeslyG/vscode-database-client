import { targetId } from "@/service/sessionKey";
import { ProfileLifecycle } from "@/service/profileLifecycle";
import * as vscode from "vscode";
import { ConfigKey, MessageType } from "@/common/constants";
import { Global } from "@/common/global";
import { Util } from "@/common/util";
import { ViewManager } from "@/common/viewManager";
import { Node } from "@/model/interface/node";
import { ExportService } from "@/service/export/exportService";
import { QueryUnit } from "@/service/queryUnit";
import { ServiceManager } from "@/service/serviceManager";
import { ResultBinding, ExportMessage, viewRows, NextPageMessage, QueryWorkspaceMessage, SqlMessage } from "./resultMessages";

export class QueryWorkspacePage {
    private static exportService: ExportService;

    private static getExportService(): ExportService {
        if (!this.exportService) {
            this.exportService = new ExportService();
        }
        return this.exportService;
    }

    public static async open(connection: Node, initialSql: string = "", message?: QueryWorkspaceMessage): Promise<void> {
        // Keep a retired tab (and its unsaved SQL) separate from a reopened profile.
        const viewId = `QueryWorkspace:${targetId(connection)}`;
        if (!ProfileLifecycle.canExecute(connection)) {
            if (!message) vscode.window.showErrorMessage(ProfileLifecycle.closedMessage());
            return;
        }

        await ViewManager.createWebviewPanel({
            singlePage: true,
            splitView: false,
            path: "queryWorkspace",
            title: vscode.l10n.t("Query"),
            type: viewId,
            iconPath: Global.getExtPath("resources", "icon", "query.svg"),
            eventHandler: (handler) => {
                const result = new ResultBinding(handler.panel ?? handler, message?.type, message?.content);
                const current = () => {
                    if (ProfileLifecycle.canExecute(connection)) return true;
                    handler.emit(MessageType.ERROR, { message: ProfileLifecycle.closedMessage() });
                    return false;
                };
                handler.on("init", () => {
                    if (!current()) return;
                    if (message) {
                        handler.emit(message.type, {
                            ...message.content,
                            resultId: result.id,
                            dbType: connection.dbType,
                            viewId,
                        });
                    } else {
                        handler.emit(MessageType.RUN, {
                            sql: initialSql,
                            dbType: connection.dbType,
                            viewId,
                        });
                    }
                }).on<SqlMessage>("execute", (params) => {
                    if (!current()) return;
                    return QueryUnit.runQuery(params.sql, connection, {
                        viewId,
                        split: false,
                        recordHistory: true,
                        viewMode: "workspace",
                    }, handler.panel);
                }).on<NextPageMessage>("next", async (params) => {
                    if (!current()) return;
                    if (!result.matches(params.resultId, params.sql)) return;
                    const executeTime = new Date().getTime();
                    const sql = ServiceManager.getPageService(connection.dbType).build(params.sql, params.pageNum, params.pageSize);
                    try {
                        const rows = await connection.execute<unknown[]>(sql);
                        const costTime = new Date().getTime() - executeTime;
                        if (current() && result.matches(params.resultId)) handler.emit(MessageType.NEXT_PAGE, { resultId: params.resultId, nextResultId: result.nextPage(), sql, data: viewRows(connection.dbType, rows), costTime });
                    } catch (error) {
                        if (result.matches(params.resultId)) handler.emit(MessageType.ERROR, { resultId: params.resultId, sql, message: error instanceof Error ? error.message : String(error) });
                    }
                }).on<ExportMessage>("export", (params) => {
                    if (!current()) return;
                    if (!result.matches(params.resultId, params.option.sql)) return;
                    return this.getExportService().export({ ...params.option, dbOption: connection }).then(() => {
                        handler.emit("EXPORT_DONE", { resultId: params.resultId });
                    });
                }).on<number>("changePageSize", (pageSize) => {
                    Global.updateConfig(ConfigKey.DEFAULT_LIMIT, pageSize);
                }).on<string>("copy", value => {
                    Util.copyToBoard(value);
                });
            },
        });
    }
}
