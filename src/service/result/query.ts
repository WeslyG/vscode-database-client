import { ProfileLifecycle } from "@/service/profileLifecycle";
import { sessionKey } from "@/service/sessionKey";
import { ColumnMeta, FieldInfo } from "@/common/typeDef"
import { Util } from "@/common/util"
import { ConnectionManager } from "@/service/connectionManager"
import { QueryRunner } from "@/service/connect/queryRunner"
import { EsQuery, EsRequest } from "@/model/es/esRequest"
import { ServiceManager } from "@/service/serviceManager"
import { queryTitle } from "./queryTitle"
import { basename, extname } from "path"
import { ViewColumn, window } from "vscode"
import { Trans } from "@/common/trans"
import { ConfigKey, DatabaseType, MessageType, ModelType } from "../../common/constants"
import { Global } from "../../common/global"
import { ViewManager, ViewOption } from "../../common/viewManager"
import { Node } from "../../model/interface/node"
import { ColumnNode } from "../../model/other/columnNode"
import { ExportService } from "../export/exportService"
import { QueryOption, QueryUnit } from "../queryUnit"
import { DataResponse, DMLResponse, MessageResponse, QueryResult, RunResponse } from "./queryResponse"
import { TableNode } from "../../model/main/tableNode"
import * as vscode from 'vscode';
import { Console } from "@/common/Console"
import { parseTableReference } from "@/common/tableReference"
import { resultMessageText } from "./resultMessageText"
import { ExportMessage, viewRows, NextPageMessage, SaveModifyMessage, SqlMessage } from "./resultMessages"

class QueryParam<T> {
    public connection!: Node;
    public singlePage?: boolean;
    public type!: MessageType;
    public res!: T;
    public queryOption?: QueryOption;
}

export class QueryPage {

    private static exportService: ExportService;

    private static getExportService(): ExportService {
        if (!this.exportService) {
            this.exportService = new ExportService();
        }
        return this.exportService;
    }

    public static async send(queryParam: QueryParam<QueryResult>) {

        const dbOption: Node = queryParam.connection;
        if (!ProfileLifecycle.canExecute(dbOption)) return;
        if (queryParam.queryOption?.viewMode === "workspace") {
            await QueryPage.adaptData(queryParam);
            queryParam.res.transId = Trans.transId;
            queryParam.res.viewId = queryParam.queryOption?.viewId;
            const { QueryWorkspacePage } = await import("./queryWorkspace");
            await QueryWorkspacePage.open(dbOption, "", {
                type: queryParam.type,
                content: queryParam.res,
            });
            return;
        }
        await QueryPage.adaptData(queryParam);
        if (!ProfileLifecycle.canExecute(dbOption)) return;
        const type = this.keepSingle(queryParam);
        // the tab says what it holds: a table, a collection, an index, or the statement's
        // own target. "Query" for all of them made the tabs indistinguishable.
        const title = (queryParam.res as DataResponse).table
            || queryTitle((queryParam.res as RunResponse).sql)
            || vscode.l10n.t('Query');

        const option: ViewOption = {
            singlePage: true,
            splitView: this.isActiveSql(queryParam.queryOption),
            path: 'result', title, type,
            iconPath: Global.getExtPath("resources", "icon", "query.svg"),
            eventHandler: async (handler) => {
                const current = () => {
                    if (ProfileLifecycle.canExecute(dbOption)) return true;
                    handler.emit(MessageType.ERROR, { message: ProfileLifecycle.closedMessage() });
                    return false;
                };
                handler.on("init", () => {
                    handler.panel.title = title;
                    queryParam.res.transId = Trans.transId;
                    queryParam.res.viewId = queryParam.queryOption?.viewId;
                    handler.emit(queryParam.type, {
                        ...queryParam.res, dbType: dbOption.dbType,
                        showOpenDesignBtn: dbOption.contextValue == ModelType.TABLE
                    })
                }).on('cancel', () => {
                    if (!current()) return;
                    // the grid's Stop button: the session is dropped, which is what actually
                    // stops the driver; the statement then reports itself as cancelled
                    QueryRunner.cancel(sessionKey(dbOption));
                }).on<SqlMessage>('execute', (params) => {
                    if (!current()) return;
                    // Running a statement from inside the tab must not split it: only the
                    // user pins a tab (double-click), and until then every query belongs
                    // to the same reusable slot.
                    return QueryUnit.runQuery(params.sql, dbOption, queryParam.queryOption, handler.panel);
                }).on<NextPageMessage>('next', async (params) => {
                    if (!current()) return;
                    const executeTime = new Date().getTime();
                    try {
                        const sql = ServiceManager.getPageService(dbOption.dbType).build(params.sql, params.pageNum, params.pageSize)
                        const rows = await dbOption.execute<unknown[]>(sql);
                        const costTime = Date.now() - executeTime;
                        handler.emit(MessageType.NEXT_PAGE, { sql, data: viewRows(dbOption.dbType, rows), costTime });
                    } catch (error) {
                        // The grid clears its spinner on a terminal message, including Stop.
                        const message = error instanceof Error ? error.message : String(error);
                        handler.emit(MessageType.ERROR, { sql: params.sql, message });
                    }
                }).on("full", () => {
                    handler.panel.reveal(ViewColumn.One)
                }).on<EsQuery["query"]>('esFilter', (query) => {
                    if (!current()) return;
                    const esQuery = EsRequest.build((queryParam.res as DataResponse).sql, obj => {
                        obj.query = query;
                    })
                    QueryUnit.runQuery(esQuery, dbOption, queryParam.queryOption);
                }).on<EsQuery["sort"]>('esSort', (sort) => {
                    if (!current()) return;
                    const esQuery = EsRequest.build((queryParam.res as DataResponse).sql, obj => {
                        obj.sort = sort;
                    })
                    QueryUnit.runQuery(esQuery, dbOption, queryParam.queryOption);
                }).on<string>('copy', value => {
                    Util.copyToBoard(value)
                }).on<SqlMessage>('count', async (params) => {
                    if (!current()) return;
                    try {
                        const data = dbOption.dbType == DatabaseType.MONGO_DB
                            ? await dbOption.execute(params.sql.replace(/(.+?find\(.+?\)).+/i, '$1').replace("find", "count"))
                            : (await dbOption.execute<Array<Record<string, unknown>>>(params.sql.replace(/\bSELECT\b.+?\bFROM\b/i, 'select count(*) count from')))[0].count;
                        if (current()) handler.emit('COUNT', { data: typeof data === 'bigint' ? String(data) : data });
                    } catch (error) {
                        if (current()) Console.reportError(error);
                    }
                }).on<ExportMessage>('export', (params) => {
                    if (!current()) return;
                    this.getExportService().export({ ...params.option, request: queryParam.res.request, dbOption }).then(() => {
                        handler.emit('EXPORT_DONE')
                    })
                }).on<number>('changePageSize', (pageSize) => {
                    Global.updateConfig(ConfigKey.DEFAULT_LIMIT, pageSize)
                }).on('dataModify', () => {
                    if (handler.panel.title.indexOf("*") == -1) handler.panel.title = `${handler.panel.title}*`
                }).on<SaveModifyMessage | string>("saveModify", async (payload) => {
                    // Accepts either the new structured form ({statements:[{sql,values}]})
                    // or a bare SQL string from an older webview bundle.
                    const message: SaveModifyMessage = typeof payload === "string" ? {} : payload;
                    const statements = Array.isArray(message.statements)
                        ? message.statements
                        : (typeof payload === 'string' ? [{ sql: payload }] : []);
                    if (!statements.length) {
                        handler.emit('updateSuccess')
                        return;
                    }
                    try {
                        // Wait for driver acknowledgement before clearing the dirty marker.
                        const connection = await ConnectionManager.getConnection(dbOption)
                        await QueryUnit.runStatements(connection, statements)
                        handler.emit('updateSuccess')
                        handler.panel.title = handler.panel.title.replace("*", "")
                    } catch (err) {
                        Console.reportError(err, vscode.l10n.t('Save failed'))
                        handler.emit("updateFail", { message: err instanceof Error ? err.message : String(err) })
                    }
                }).on('designTable', () => {
                    if (!current()) return;
                    (dbOption as TableNode).designTable()
                })
            }
        };

        // A webview panel, as before. The custom editor gave real preview tabs, but it also
        // put the result in a text document, and a result that opens as text is a query
        // without a grid: the tab mechanics are not worth the interface.
        ViewManager.createWebviewPanel(option)

    }

    private static async adaptData(queryParam: QueryParam<QueryResult>) {
        switch (queryParam.type) {
            case MessageType.DATA: {
                const res = queryParam.res as DataResponse;
                res.data = viewRows(queryParam.connection.dbType, res.data);
                if (res.snapshot) {
                    // DELETE FROM ... RETURNING describes removed rows, not a live table.
                    res.columnList = [];
                } else if (queryParam.connection.dbType == DatabaseType.ES) {
                    await this.loadEsColumnList(queryParam as QueryParam<DataResponse>);
                } else if (queryParam.connection.dbType == DatabaseType.MONGO_DB) {
                    await this.loadMongoColumnList(queryParam as QueryParam<DataResponse>);
                } else {
                    await this.loadColumnList(queryParam as QueryParam<DataResponse>);
                }
                const pageSize = ServiceManager.getPageService(queryParam.connection.dbType).getPageSize(res.sql);
                res.pageSize = (res.data?.length && res.data.length > pageSize)
                    ? res.data.length : pageSize;
                break;
            }
            case MessageType.MESSAGE_BLOCK:
            case MessageType.DML:
            case MessageType.DDL:
            case MessageType.ERROR: {
                const message = resultMessageText(queryParam.type, queryParam.res as DMLResponse);
                if (message !== undefined) {
                    (queryParam.res as MessageResponse).message = message;
                }
                break;
            }
        }
    }

    private static keepSingle(queryParam: QueryParam<QueryResult>): string | undefined {
        if (typeof queryParam.singlePage === 'undefined') {
            queryParam.singlePage = true;
        }
        if (!queryParam.queryOption) {
            queryParam.queryOption = {
                viewId: "Query"
            }
        }
        return queryParam.queryOption.viewId;
    }

    private static isActiveSql(option?: QueryOption): boolean {

        if (!window.activeTextEditor || !window.activeTextEditor.document || option?.split === false) { return false; }

        const extName = extname(window.activeTextEditor.document.fileName)?.toLowerCase()
        const fileName = basename(window.activeTextEditor.document.fileName)?.toLowerCase()

        return extName == '.sql' || fileName.match(/mock.json$/) != null || extName == '.es';
    }

    private static async loadEsColumnList(queryParam: QueryParam<DataResponse>) {
        const indexName = queryParam.res.sql.split(' ')[1].split('/')[1];
        queryParam.res.table = indexName
        // count, continue
        if (queryParam.res.fields.length == 1) {
            queryParam.res.columnList = queryParam.res.fields
            return;
        }
        queryParam.res.primaryKey = '_id'
        queryParam.res.tableCount = 1

        queryParam.res.columnList = queryParam.res.fields.slice(4)
    }

    private static async loadMongoColumnList(queryParam: QueryParam<DataResponse>) {
        const parse = queryParam.res.sql.match(/db\('(.+?)'\)\.collection\('(.+?)'\)/);
        queryParam.res.database = parse![1]
        queryParam.res.table = parse![2]
        queryParam.res.primaryKey = '_id'
        queryParam.res.tableCount = 1
        queryParam.res.columnList = queryParam.res.fields
    }

    private static async loadColumnList(queryParam: QueryParam<DataResponse>) {
        // fix null point on result view
        queryParam.res.columnList = []
        const sqlList = queryParam.res.sql.match(/(?<=\b(from|join)\b\s*)(\S+)/gi)
        if (!sqlList || sqlList.length == 0) {
            return;
        }

        let tableName = sqlList[0]
        let database: string;

        if (queryParam.connection.dbType == DatabaseType.MSSQL && tableName.indexOf(".") != -1) {
            tableName = tableName.split(".")[1]
        }

        const fields = queryParam.res.fields
        if (fields && fields[0]?.orgTable) {
            tableName = fields[0].orgTable;
            database = fields[0].schema || fields[0].db;
            queryParam.res.database = database;
        } else {
            // The SQL may name the table as "keyspace"."customers", demo.customers or just
            // customers. The tree looks a table up by its own label, so a qualified name has
            // to be taken apart - stripping only the outer quotes left `demo"."customers`,
            // which matched nothing, and the result fell back to the plain query view.
            const reference = parseTableReference(tableName)
            tableName = reference.table
            if (reference.schema && !queryParam.res.database) {
                queryParam.res.database = reference.schema
            }
        }

        const tableNode = queryParam.connection.getByRegion(tableName)
        if (tableNode) {
            let primaryKey: string | undefined;
            const primaryKeyList: ColumnMeta[] = [];
            const columnList = (await tableNode.getChildren() as ColumnNode[]).map((columnNode) => {
                if (columnNode.isPrimaryKey) {
                    primaryKey = columnNode.column.name;
                    primaryKeyList.push(columnNode.column)
                }
                return columnNode.column;
            });
            queryParam.res.primaryKey = primaryKey;
            queryParam.res.columnList = columnList;
            queryParam.res.primaryKeyList = primaryKeyList;
            // compatible sqlite empty result.
            if (queryParam.res.fields.length == 0) {
                queryParam.res.fields = columnList as unknown as FieldInfo[];
            }
        }
        queryParam.res.tableCount = sqlList.length;
        queryParam.res.table = tableName;
    }

}
