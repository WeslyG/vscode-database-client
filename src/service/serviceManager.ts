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
import { MysqlStatusService } from "./status/mysqlStatusService";
import { StatusService } from "./status/statusService";
import { ViewManager } from "../common/viewManager";
import { DatabaseCache } from "./common/databaseCache";
import { HistoryRecorder } from "./common/historyRecorder";
import { SqlDialect } from "./dialect/sqlDialect";
import { descriptorOf } from "./databaseTypes";
import { DumpService } from "./dump/dumpService";
import { ImportService } from "./import/importService";
import { MockRunner } from "./mock/mockRunner";
import { PageService } from "./page/pageService";
import { MysqlSettingService } from "./setting/MysqlSettingService";
import { SettingService } from "./setting/settingService";
import ConnectionProvider from "@/model/ssh/connectionProvider";
import { HighlightCreator } from "@/provider/codelen/highlightCreator";
import { SQLSymbolProvide } from "@/provider/sqlSymbolProvide";
import { ConnectionListView } from "@/provider/connectionListView";

export class ServiceManager {

    public static instance: ServiceManager;
    public connectService = new ConnectService();
    public historyService = new HistoryRecorder();
    public mockRunner: MockRunner;
    public provider!: DbTreeDataProvider;
    public settingService!: SettingService;
    public statusService!: StatusService;
    public codeLenProvider!: SqlCodeLensProvider;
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
        ServiceManager.instance = this;
        this.isInit = true
        return res
    }


    private initTreeView() {
        this.provider = new DbTreeDataProvider(this.context, CacheKey.DATBASE_CONECTIONS);
        // the list is drawn by a webview: a TreeView cannot hold a search box, style tags
        // or be laid out the way we want
        const registration = vscode.window.registerWebviewViewProvider(
            ConnectionListView.viewType,
            new ConnectionListView(this.context.extensionUri, this.context),
            { webviewOptions: { retainContextWhenHidden: true } },
        );
        return registration;
    }

    private initMysqlService() {
        this.settingService = new MysqlSettingService();
        this.statusService = new MysqlStatusService()
    }

    public static getDumpService(dbType?: DatabaseType): DumpService {
        return descriptorOf(dbType).dump();
    }

    public static getImportService(dbType?: DatabaseType): ImportService {
        return descriptorOf(dbType).import();
    }

    public static getDialect(dbType?: DatabaseType): SqlDialect {
        return descriptorOf(dbType).dialect();
    }

    public static getPageService(databaseType?: DatabaseType): PageService {
        return descriptorOf(databaseType).page();
    }

}
