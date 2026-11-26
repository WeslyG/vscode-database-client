import { CacheKey, DatabaseType } from "@/common/constants";
import { SqlCodeLensProvider } from "@/provider/codelen/sqlCodeLensProvider";
import * as vscode from "vscode";
import { ExtensionContext } from "vscode";
import { FileManager } from "../common/filesManager";
import { Global } from "../common/global";
import { CompletionProvider } from "../provider/complete/completionProvider";
import { SqlFormattingProvider } from "../provider/sqlFormattingProvider";
import { TableInfoHoverProvider } from "../provider/tableInfoHoverProvider";
import { DbTreeDataProvider } from "../provider/treeDataProvider";
import { ConnectService } from "./connect/connectService";
import { SecretStore } from "./secretStore";
import { GlobalState, WorkState } from "@/common/state";
import { Console } from "@/common/Console"
import { TagDecorationProvider } from "@/provider/tagDecorationProvider";
import { MysqlStatusService } from "./status/mysqlStatusService";
import { StatusService } from "./status/statusService";
import { ViewManager } from "../common/viewManager";
import { DatabaseCache } from "./common/databaseCache";
import { HistoryRecorder } from "./common/historyRecorder";
import { EsDialect } from "./dialect/esDialect";
import { MongoDialect } from "./dialect/mongoDialect";
import { MssqlDIalect } from "./dialect/mssqlDIalect";
import { MysqlDialect } from "./dialect/mysqlDialect";
import { OracleDialect } from "./dialect/oracleDialect";
import { KingbaseDialect } from "./dialect/kingbaseDialect";
import { DamengDialect } from "./dialect/damengDialect";
import { ClickHouseDialect } from "./dialect/clickHouseDialect";
import { DorisDialect } from "./dialect/dorisDialect";
import { TDengineDialect } from "./dialect/tdengineDialect";
import { DuckDBDialect } from "./dialect/duckdbDialect";
import { PostgreSqlDialect } from "./dialect/postgreSqlDialect";
import { RedshiftDialect } from "./dialect/redshiftDialect";
import { SnowflakeDialect } from "./dialect/snowflakeDialect";
import { SqlDialect } from "./dialect/sqlDialect";
import { DumpService } from "./dump/dumpService";
import { KingbaseDumpService } from "./dump/kingbaseDumpService";
import { DamengDumpService } from "./dump/damengDumpService";
import { ImportService } from "./import/importService";
import { MysqlImportService } from "./import/mysqlImportService";
import { PostgresqlImortService } from "./import/postgresqlImortService";
import { SqlServerImportService } from "./import/sqlServerImportService";
import { KingbaseImportService } from "./import/kingbaseImportService";
import { DamengImportService } from "./import/damengImportService";
import { MockRunner } from "./mock/mockRunner";
import { EsPageService } from "./page/esPageService";
import { MssqlPageService } from "./page/mssqlPageService";
import { MysqlPageSerivce } from "./page/mysqlPageSerivce";
import { OraclePageService } from "./page/oraclePageService";
import { DamengPageService } from "./page/damengPageService";
import { PageService } from "./page/pageService";
import { PostgreSqlPageService } from "./page/postgreSqlPageService";
import { MysqlSettingService } from "./setting/MysqlSettingService";
import { SettingService } from "./setting/settingService";
import ConnectionProvider from "@/model/ssh/connectionProvider";
import { SqliTeDialect } from "./dialect/sqliteDialect";
import { MongoPageService } from "./page/mongoPageService";
import { HighlightCreator } from "@/provider/codelen/highlightCreator";
import { SQLSymbolProvide } from "@/provider/sqlSymbolProvide";
import { MysqlDumpService } from "./dump/mysqlDumpService";

class GenericImportService extends ImportService { }

export class ServiceManager {

    public static instance: ServiceManager;
    public connectService = new ConnectService();
    public historyService = new HistoryRecorder();
    public mockRunner: MockRunner;
    public provider: DbTreeDataProvider;
    public settingService: SettingService;
    public statusService: StatusService;
    public codeLenProvider: SqlCodeLensProvider;
    private isInit = false;

    constructor(private readonly context: ExtensionContext) {
        Global.context = context;
        SecretStore.init(context.secrets);
        this.mockRunner = new MockRunner();
        DatabaseCache.initCache();
        ViewManager.initExtesnsionPath(context.extensionPath);
        FileManager.init(context)
        new ConnectionProvider();
    }

    public init(): vscode.Disposable[] {
        if (this.isInit) { return [] }
        const codeLenProvider = new SqlCodeLensProvider();
        this.codeLenProvider = codeLenProvider;
        new HighlightCreator()
        const res: vscode.Disposable[] = [
            vscode.languages.registerDocumentRangeFormattingEditProvider('sql', new SqlFormattingProvider()),
            vscode.languages.registerCodeLensProvider('sql', codeLenProvider),
            vscode.languages.registerDocumentSymbolProvider('sql', new SQLSymbolProvide()),
            vscode.languages.registerHoverProvider('sql', new TableInfoHoverProvider()),
            vscode.languages.registerCompletionItemProvider('sql', new CompletionProvider(), ' ', '.', ">", "<", "=", "(")
        ]

        this.initMysqlService();
        res.push(this.initTreeView())
        // res.push(vscode.window.createTreeView("github.cweijan.history",{treeDataProvider:new HistoryProvider(this.context)}))
        ServiceManager.instance = this;
        this.isInit = true
        void this.migrateSecrets()
        return res
    }


    /**
     * Moves credentials that older versions left in plain text into the keychain and
     * drops keychain entries whose connection is gone. Runs once per activation; a
     * failure here must not stop the extension from starting.
     */
    private async migrateSecrets() {
        try {
            await SecretStore.migrateLegacyScope();
            await this.mergeWorkspaceConnections();
            const connections = GlobalState.get<{ [key: string]: any }>(CacheKey.DATBASE_CONECTIONS, {});
            let changed = await SecretStore.migrate(connections);
            // the connection target is gone: drop the fields that used to record it
            for (const connection of Object.values(connections)) {
                for (const field of ["global", "isGlobal"]) {
                    if (field in (connection as any)) {
                        delete (connection as any)[field];
                        changed = true;
                    }
                }
            }
            if (changed) {
                await GlobalState.update(CacheKey.DATBASE_CONECTIONS, connections);
            }
            const live = (await this.provider.getConnectionNodes())
                .map((node) => SecretStore.id(node.key));
            await SecretStore.prune(live);
        } catch (error) {
            Console.log(`secret migration failed: ${error?.message || error}`);
        }
    }

    /**
     * Connections used to be storable per workspace. Everything is local and single
     * user now, so anything left in the workspace scope is folded into the one store
     * once, then the workspace key is dropped.
     */
    private async mergeWorkspaceConnections() {
        const workspace = WorkState.get<{ [key: string]: any }>(CacheKey.DATBASE_CONECTIONS, {});
        const keys = Object.keys(workspace);
        if (!keys.length) return;
        const global = GlobalState.get<{ [key: string]: any }>(CacheKey.DATBASE_CONECTIONS, {});
        for (const key of keys) {
            if (!global[key]) {
                global[key] = workspace[key];
            }
        }
        await GlobalState.update(CacheKey.DATBASE_CONECTIONS, global);
        await WorkState.update(CacheKey.DATBASE_CONECTIONS, {});
    }

    private initTreeView() {
        this.provider = new DbTreeDataProvider(this.context, CacheKey.DATBASE_CONECTIONS);
        const treeview = vscode.window.createTreeView("activitybar.dbclient.sql", {
            treeDataProvider: this.provider,
        });
        treeview.onDidCollapseElement((event) => {
            DatabaseCache.storeElementState(event.element, vscode.TreeItemCollapsibleState.Collapsed);
        });
        treeview.onDidExpandElement((event) => {
            DatabaseCache.storeElementState(event.element, vscode.TreeItemCollapsibleState.Expanded);
        });
        TagDecorationProvider.register();
        this.provider.attachTreeView(treeview);
        return treeview;
    }

    private initMysqlService() {
        this.settingService = new MysqlSettingService();
        this.statusService = new MysqlStatusService()
    }

    public static getDumpService(dbType: DatabaseType): DumpService {
        if (!dbType) dbType = DatabaseType.MYSQL
        switch (dbType) {
            case DatabaseType.MYSQL:
                return new MysqlDumpService()
            case DatabaseType.DORIS:
                return new MysqlDumpService()
            case DatabaseType.TDENGINE:
                return new DumpService()
            case DatabaseType.KINGBASE:
                return new KingbaseDumpService()
            case DatabaseType.DAMENG:
                return new DamengDumpService()
        }
        return new DumpService()
    }

    public static getImportService(dbType: DatabaseType) {
        if (!dbType) dbType = DatabaseType.MYSQL
        switch (dbType) {
            case DatabaseType.DORIS:
                return new MysqlImportService();
            case DatabaseType.TDENGINE:
                return new GenericImportService();
            case DatabaseType.MSSQL:
                return new SqlServerImportService()
            case DatabaseType.PG:
                return new PostgresqlImortService();
            case DatabaseType.REDSHIFT:
                return new PostgresqlImortService();
            case DatabaseType.SNOWFLAKE:
                return new PostgresqlImortService();
            case DatabaseType.KINGBASE:
                return new KingbaseImportService();
            case DatabaseType.DAMENG:
                return new DamengImportService();
        }
        return new MysqlImportService()
    }

    public static getDialect(dbType: DatabaseType): SqlDialect {
        if (!dbType) dbType = DatabaseType.MYSQL
        switch (dbType) {
            case DatabaseType.MSSQL:
                return new MssqlDIalect()
            case DatabaseType.SQLITE:
                return new SqliTeDialect()
            case DatabaseType.CLICKHOUSE:
                return new ClickHouseDialect();
            case DatabaseType.DORIS:
                return new DorisDialect();
            case DatabaseType.TDENGINE:
                return new TDengineDialect();
            case DatabaseType.DUCKDB:
                return new DuckDBDialect();
            case DatabaseType.PG:
                return new PostgreSqlDialect();
            case DatabaseType.REDSHIFT:
                return new RedshiftDialect();
            case DatabaseType.SNOWFLAKE:
                return new SnowflakeDialect();
            case DatabaseType.KINGBASE:
                return new KingbaseDialect();
            case DatabaseType.DAMENG:
                return new DamengDialect();
            case DatabaseType.ORACLE:
                return new OracleDialect();
            case DatabaseType.ES:
                return new EsDialect();
            case DatabaseType.MONGO_DB:
                return new MongoDialect();
        }
        return new MysqlDialect()
    }

    public static getPageService(databaseType: DatabaseType): PageService {
        if (!databaseType) databaseType = DatabaseType.MYSQL
        switch (databaseType) {
            case DatabaseType.MSSQL:
                return new MssqlPageService();
            case DatabaseType.PG:
                return new PostgreSqlPageService();
            case DatabaseType.REDSHIFT:
                return new PostgreSqlPageService();
            case DatabaseType.SNOWFLAKE:
                return new PostgreSqlPageService();
            case DatabaseType.CLICKHOUSE:
                return new PostgreSqlPageService();
            case DatabaseType.DORIS:
                return new MysqlPageSerivce();
            case DatabaseType.TDENGINE:
                return new PostgreSqlPageService();
            case DatabaseType.DUCKDB:
                return new PostgreSqlPageService();
            case DatabaseType.KINGBASE:
                return new PostgreSqlPageService();
            case DatabaseType.DAMENG:
                return new DamengPageService();
            case DatabaseType.ORACLE:
                return new OraclePageService();
            case DatabaseType.MONGO_DB:
                return new MongoPageService();
            case DatabaseType.ES:
                return new EsPageService();
        }

        return new MysqlPageSerivce();
    }

}
