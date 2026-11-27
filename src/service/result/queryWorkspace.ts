import * as vscode from "vscode";
import { ConfigKey, MessageType } from "@/common/constants";
import { Global } from "@/common/global";
import { Util } from "@/common/util";
import { ViewManager } from "@/common/viewManager";
import { Node } from "@/model/interface/node";
import { ExportService } from "@/service/export/exportService";
import { QueryUnit } from "@/service/queryUnit";
import { ServiceManager } from "@/service/serviceManager";
import { ExportContext } from "@/service/export/exportContext";

/** Payload of the "execute" message sent by the workspace webview. */
interface SqlMessage {
    sql: string;
}

/** Payload of the "next" message: the SQL to page plus the target page. */
interface NextPageMessage extends SqlMessage {
    pageNum: number;
    pageSize: number;
}

/** Payload of the "export" message: the export options chosen in the webview. */
interface ExportMessage {
    option: ExportContext;
}

export interface QueryWorkspaceMessage {
    type: MessageType | string;
    content: object;
}

export class QueryWorkspacePage {
    private static exportService: ExportService;

    private static getExportService(): ExportService {
        if (!this.exportService) {
            this.exportService = new ExportService();
        }
        return this.exportService;
    }

    public static async open(connection: Node, initialSql: string = "", message?: QueryWorkspaceMessage): Promise<void> {
        const viewId = `QueryWorkspace:${connection.getConnectId({ withSchema: true })}`;

        await ViewManager.createWebviewPanel({
            singlePage: true,
            splitView: false,
            path: "queryWorkspace",
            title: vscode.l10n.t("Query"),
            type: viewId,
            iconPath: Global.getExtPath("resources", "icon", "query.svg"),
            eventHandler: (handler) => {
                handler.on("init", () => {
                    if (message) {
                        handler.emit(message.type, {
                            ...message.content,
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
                    QueryUnit.runQuery(params.sql, connection, {
                        viewId,
                        split: false,
                        recordHistory: true,
                        viewMode: "workspace",
                    });
                }).on<NextPageMessage>("next", async (params) => {
                    const executeTime = new Date().getTime();
                    const sql = ServiceManager.getPageService(connection.dbType).build(params.sql, params.pageNum, params.pageSize);
                    connection.execute(sql).then((rows) => {
                        const costTime = new Date().getTime() - executeTime;
                        handler.emit(MessageType.NEXT_PAGE, { sql, data: rows, costTime });
                    });
                }).on<ExportMessage>("export", (params) => {
                    this.getExportService().export({ ...params.option, dbOption: connection }).then(() => {
                        handler.emit("EXPORT_DONE");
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
