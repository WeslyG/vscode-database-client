"use strict";

import * as vscode from "vscode";
import { CodeCommand } from "./common/constants"
import { ConnectionNode } from "./model/database/connectionNode"
import { SchemaNode } from "./model/database/schemaNode"
import { UserGroup } from "./model/database/userGroup"
import { CopyAble } from "./model/interface/copyAble"
import { FunctionNode } from "./model/main/function"
import { FunctionGroup } from "./model/main/functionGroup"
import { ProcedureNode } from "./model/main/procedure"
import { ProcedureGroup } from "./model/main/procedureGroup"
import { TableGroup } from "./model/main/tableGroup"
import { TableNode } from "./model/main/tableNode"
import { TriggerNode } from "./model/main/trigger"
import { TriggerGroup } from "./model/main/triggerGroup"
import { ViewGroup } from "./model/main/viewGroup"
import { ViewNode } from "./model/main/viewNode"
import { ColumnNode } from "./model/other/columnNode"
import { Console } from "./common/Console"
import { errorText } from "./provider/errorText"
import { installLocalOnlyGuard } from "./common/localOnly"
// Don't change last order, it will occur circular reference
import { ServiceManager } from "./service/serviceManager"
import { QueryUnit } from "./service/queryUnit"

import { ConnectionManager } from "./service/connectionManager"
import { QueryNode } from "./model/query/queryNode"
import { QueryGroup } from "./model/query/queryGroup"
import { Node } from "./model/interface/node"
import { DbTreeDataProvider } from "./provider/treeDataProvider"
import { UserNode } from "./model/database/userNode"
import { EsConnectionNode } from "./model/es/model/esConnectionNode"
import { ESIndexNode } from "./model/es/model/esIndexNode"
import { activeEs } from "./model/es/provider/main"
import { RedisConnectionNode } from "./model/redis/redisConnectionNode"
import KeyNode from "./model/redis/keyNode"
import { KafkaTopicNode } from "./model/kafka/kafkaTopicNode"
import { RabbitMQQueueNode } from "./model/rabbitmq/rabbitmqQueueNode"
import { S3BucketNode } from "./model/s3/s3BucketNode"
import { S3FolderNode } from "./model/s3/s3FolderNode"
import { S3ObjectNode } from "./model/s3/s3ObjectNode"
import { ZooKeeperZnodeNode } from "./model/zookeeper/zookeeperZnodeNode"
import { DiffService } from "./service/diff/diffService"
import { DatabaseCache } from "./service/common/databaseCache"
import { FileNode } from "./model/ssh/fileNode"
import { SSHConnectionNode } from "./model/ssh/sshConnectionNode"
import { FTPFileNode } from "./model/ftp/ftpFileNode"
import { HistoryNode } from "./provider/history/historyNode"
import { ConnectService } from "./service/connect/connectService"
export function activate(context: vscode.ExtensionContext) {

    // Local-only build: no connection data ever leaves this machine.
    installLocalOnlyGuard()


    const serviceManager = new ServiceManager(context)

    activeEs(context)

    ConnectionNode.init()
    context.subscriptions.push(
        ...serviceManager.init(),
        vscode.window.onDidChangeActiveTextEditor(detectActive),
        ConnectService.listenConfig(),
        ...initCommand(({
	[CodeCommand.Refresh]: async (node: Node) => {
		if (node) {
			await node.getChildren(true);
		} else {
			DatabaseCache.clearCache();
		}
		DbTreeDataProvider.refresh(node);
	},
	[CodeCommand.RecordHistory]: (sql: string, costTime: number) => {
		serviceManager.historyService.recordHistory(sql, costTime);
	},
	'dbclient.history.open': () => serviceManager.historyService.showHistory(),
	'dbclient.setting.open': () => {
		serviceManager.settingService.open();
	},
	'dbclient.server.info': (connectionNode: ConnectionNode) => {
		serviceManager.statusService.show(connectionNode);
	},
	'dbclient.name.copy': (copyAble: CopyAble) => {
		copyAble.copyName();
	},
	...{
		'dbclient.tree.sort': async () => {
			const current = DbTreeDataProvider.sortMode();
			const items = [
				{ label: vscode.l10n.t("Connection name"), description: "A → Z", mode: "name" as const },
				{ label: vscode.l10n.t("Database type"), description: "MySQL, PostgreSQL, …", mode: "type" as const },
				{ label: vscode.l10n.t("Recently connected"), description: vscode.l10n.t("newest first"), mode: "recent" as const },
			].map((item) => ({ ...item, picked: item.mode == current }));
			const picked = await vscode.window.showQuickPick(items, {
				title: vscode.l10n.t("Sort connections"),
				placeHolder: vscode.l10n.t("How should the connection list be ordered?"),
			});
			if (!picked) return;
			await DbTreeDataProvider.setSortMode(picked.mode);
		},
		'dbclient.connection.add': () => {
			serviceManager.connectService.openConnect(serviceManager.provider);
		},
		'dbclient.connection.edit': (connectionNode: ConnectionNode) => {
			serviceManager.connectService.openConnect(connectionNode.provider!, connectionNode);
		},
		'dbclient.connection.config': () => {
			serviceManager.connectService.openConfig();
		},
		'dbclient.connection.open': (connectionNode: ConnectionNode) => {
			connectionNode.provider!.openConnection(connectionNode);
		},
		'dbclient.connection.disable': (connectionNode: ConnectionNode) => {
			connectionNode.provider!.disableConnection(connectionNode);
		},
		'dbclient.connection.delete': (connectionNode: ConnectionNode) => {
			connectionNode.deleteConnection(context);
		},
		'dbclient.host.copy': (connectionNode: ConnectionNode) => {
			connectionNode.copyName();
		}
	},
	...{
		'dbclient.struct.diff': () => {
			new DiffService().startDiff(serviceManager.provider);
		},
		'dbclient.data.export': (node: SchemaNode | TableNode) => {
			ServiceManager.getDumpService(node.dbType!).dump(node, true);
		},
		'dbclient.struct.export': (node: SchemaNode | TableNode) => {
			ServiceManager.getDumpService(node.dbType!).dump(node, false);
		},
		'dbclient.document.generate': (node: SchemaNode | TableNode) => {
			ServiceManager.getDumpService(node.dbType!).generateDocument(node);
		},
		'dbclient.data.import': (node: SchemaNode | ConnectionNode) => {
			const importService = ServiceManager.getImportService(node.dbType!);
			vscode.window.showOpenDialog({
				filters: importService.filter(),
				canSelectMany: false,
				openLabel: 'Select sql file to import',
				canSelectFiles: true,
				canSelectFolders: false
			}).then((filePath) => {
				if (filePath) {
					importService.importSql(filePath[0].fsPath, node);
				}
			});
		}
	},
	...{
		'dbclient.ssh.folder.new': (parentNode: SSHConnectionNode) => parentNode.newFolder(),
		'dbclient.ssh.file.new': (parentNode: SSHConnectionNode) => parentNode.newFile(),
		'dbclient.ssh.host.copy': (parentNode: SSHConnectionNode) => parentNode.copyIP(),
		'dbclient.ssh.forward.port': (parentNode: SSHConnectionNode) => parentNode.fowardPort(),
		'dbclient.ssh.file.upload': (parentNode: SSHConnectionNode) => parentNode.upload(),
		'dbclient.ssh.folder.open': (parentNode: SSHConnectionNode) => parentNode.openInTeriminal(),
		'dbclient.ssh.path.copy': (node: Node) => node.copyName(),
		'dbclient.ssh.socks.port': (parentNode: SSHConnectionNode) => parentNode.startSocksProxy(),
		'dbclient.log.show': () => Console.show(),
		'dbclient.ssh.file.delete': (fileNode: FileNode | SSHConnectionNode) => fileNode.delete(),
		'dbclient.ssh.file.open': (fileNode: FileNode | FTPFileNode) => fileNode.open(),
		'dbclient.ssh.file.download': (fileNode: FileNode) => fileNode.download()
	},
	...{
		'dbclient.db.active': () => {
			serviceManager.provider.activeDb();
		},
		'dbclient.db.truncate': (databaseNode: SchemaNode) => {
			databaseNode.truncateDb();
		},
		'dbclient.database.add': (connectionNode: ConnectionNode) => {
			connectionNode.createDatabase();
		},
		'dbclient.db.drop': (databaseNode: SchemaNode) => {
			databaseNode.dropDatatabase();
		}
	},
	...{
		'dbclient.mock.table': (tableNode: TableNode) => {
			serviceManager.mockRunner.create(tableNode);
		},
		'dbclient.mock.run': () => {
			serviceManager.mockRunner.runMock();
		}
	},
	...{
		'dbclient.change.user': (userNode: UserNode) => {
			userNode.changePasswordTemplate();
		},
		'dbclient.user.grant': (userNode: UserNode) => {
			userNode.grandTemplate();
		},
		'dbclient.user.sql': (userNode: UserNode) => {
			userNode.selectSqlTemplate();
		}
	},
	...{ 'dbclient.history.view': (historyNode: HistoryNode) => {
		historyNode.view();
	} },
	...{
		// runQuery() reads the SQL from the editor when the argument is nullish, but its
		// signature only admits string: null is passed through deliberately
		'dbclient.runQuery': (sql: string | null) => {
			if (typeof sql != 'string') {
				sql = null;
			}
			QueryUnit.runQuery(sql!, ConnectionManager.tryGetConnection());
		},
		'dbclient.runAllQuery': () => {
			QueryUnit.runQuery(null!, ConnectionManager.tryGetConnection(), { runAll: true });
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
			queryNode.run();
		},
		'dbclient.query.open': (queryNode: QueryNode) => {
			queryNode.open();
		},
		'dbclient.query.add': (queryGroup: QueryGroup) => {
			queryGroup.add();
		},
		'dbclient.query.rename': (queryNode: QueryNode) => {
			queryNode.rename();
		}
	},
	...{
		'dbclient.redis.connection.status': (connectionNode: RedisConnectionNode) => connectionNode.showStatus(),
		'dbclient.connection.terminal': (node: Node) => node.openTerminal(),
		'dbclient.redis.key.detail': (keyNode: KeyNode) => keyNode.detail(),
		'dbclient.redis.key.del': (keyNode: KeyNode) => keyNode.delete()
	},
	...{
		'dbclient.kafka.topic.view': (topicNode: KafkaTopicNode) => topicNode.viewMessages(),
		'dbclient.kafka.topic.send': (topicNode: KafkaTopicNode) => topicNode.sendMessage()
	},
	...{
		'dbclient.rabbitmq.queue.view': (queueNode: RabbitMQQueueNode) => queueNode.viewMessages(),
		'dbclient.rabbitmq.queue.send': (queueNode: RabbitMQQueueNode) => queueNode.sendMessage()
	},
	...{
		'dbclient.s3.object.open': (objectNode: S3ObjectNode) => objectNode.open(),
		'dbclient.s3.object.download': (objectNode: S3ObjectNode) => objectNode.download(),
		'dbclient.s3.object.delete': (objectNode: S3ObjectNode | S3FolderNode) => objectNode.delete(),
		'dbclient.s3.object.copy': (objectNode: S3ObjectNode) => objectNode.copyObject(),
		'dbclient.s3.object.presign': (objectNode: S3ObjectNode) => objectNode.createPresignedUrl(),
		'dbclient.s3.object.upload': (parentNode: S3BucketNode | S3FolderNode) => parentNode.upload(),
		'dbclient.s3.folder.new': (parentNode: S3BucketNode | S3FolderNode) => parentNode.newFolder()
	},
	...{ 'dbclient.zookeeper.znode.open': (znodeNode: ZooKeeperZnodeNode) => znodeNode.open() },
	...{
		'dbclient.show.esIndex': (indexNode: ESIndexNode) => {
			indexNode.viewData();
		},
		'dbclient.table.truncate': (tableNode: TableNode) => {
			tableNode.truncateTable();
		},
		'dbclient.table.drop': (tableNode: TableNode) => {
			tableNode.dropTable();
		},
		'dbclient.table.source': (tableNode: TableNode) => {
			if (tableNode) {
				tableNode.showSource();
			}
		},
		'dbclient.view.source': (tableNode: TableNode) => {
			if (tableNode) {
				tableNode.showSource();
			}
		},
		'dbclient.table.pin': (tableNode: TableNode) => {
			if (tableNode) {
				tableNode.pin(tableNode);
			}
		},
		'dbclient.table.unpin': (tableNode: TableNode) => {
			if (tableNode) {
				tableNode.unpin(tableNode);
			}
		}
	},
	...{
		'dbclient.column.up': (columnNode: ColumnNode) => {
			columnNode.moveUp();
		},
		'dbclient.column.down': (columnNode: ColumnNode) => {
			columnNode.moveDown();
		},
		'dbclient.column.add': (tableNode: TableNode) => {
			tableNode.addColumnTemplate();
		},
		'dbclient.column.update': (columnNode: ColumnNode) => {
			columnNode.updateColumnTemplate();
		},
		'dbclient.column.drop': (columnNode: ColumnNode) => {
			columnNode.dropColumnTemplate();
		}
	},
	...{
		'dbclient.table.find': (tableNode: TableNode) => {
			tableNode.openInNew();
		},
		'dbclient.table.filter': (tableGroup: TableGroup) => {
			tableGroup.filterTable();
		},
		'dbclient.codeLens.run': (sql: string) => {
			QueryUnit.runQuery(sql, ConnectionManager.tryGetConnection(), {
				split: true,
				recordHistory: true
			});
		},
		'dbclient.table.design': (tableNode: TableNode) => {
			tableNode.designTable();
		}
	},
	...{
		'dbclient.show.procedure': (procedureNode: ProcedureNode) => {
			procedureNode.showSource();
		},
		'dbclient.show.function': (functionNode: FunctionNode) => {
			functionNode.showSource();
		},
		'dbclient.show.trigger': (triggerNode: TriggerNode) => {
			triggerNode.showSource();
		}
	},
	...{
		'dbclient.template.sql': (tableNode: TableNode) => {
			tableNode.selectSqlTemplate();
		},
		'dbclient.template.table': (tableGroup: TableGroup) => {
			tableGroup.createTemplate();
		},
		'dbclient.template.procedure': (procedureGroup: ProcedureGroup) => {
			procedureGroup.createTemplate();
		},
		'dbclient.template.view': (viewGroup: ViewGroup) => {
			viewGroup.createTemplate();
		},
		'dbclient.template.trigger': (triggerGroup: TriggerGroup) => {
			triggerGroup.createTemplate();
		},
		'dbclient.template.function': (functionGroup: FunctionGroup) => {
			functionGroup.createTemplate();
		},
		'dbclient.template.user': (userGroup: UserGroup) => {
			userGroup.createTemplate();
		}
	},
	...{
		'dbclient.delete.user': (userNode: UserNode) => {
			userNode.drop();
		},
		'dbclient.delete.view': (viewNode: ViewNode) => {
			viewNode.drop();
		},
		'dbclient.delete.procedure': (procedureNode: ProcedureNode) => {
			procedureNode.drop();
		},
		'dbclient.delete.function': (functionNode: FunctionNode) => {
			functionNode.drop();
		},
		'dbclient.delete.trigger': (triggerNode: TriggerNode) => {
			triggerNode.drop();
		}
	}
})),
    );

}

export function deactivate() {
}

function detectActive(): void {
    const fileNode = ConnectionManager.getByActiveFile();
    if (fileNode) {
        ConnectionManager.changeActive(fileNode);
    }
}

/** A command handler: each command declares its own parameters. */
type CommandHandler = (...args: never[]) => unknown;

type CommandDefinition = Record<string, CommandHandler>;

function isThenable(value: unknown): value is PromiseLike<unknown> {
    return value !== null
        && (typeof value === "object" || typeof value === "function")
        && "then" in value
        && typeof value.then === "function";
}

function commandWrapper(commandDefinition: CommandDefinition, command: string): (...args: unknown[]) => unknown {
    return (...args: unknown[]) => {
        // Most handlers are async. A synchronous try/catch cannot observe a rejected
        // promise, so their failures used to vanish entirely: no notification, not
        // even an output-channel line, leaving the command looking like a no-op.
        // Return the promise so callers of executeCommand can await it too.
        try {
            // the registry only forwards whatever the command was called with
            const result = commandDefinition[command](...(args as never[]));
            if (isThenable(result)) {
                return Promise.resolve(result).catch(err => reportCommandError(err, command));
            }
            return result;
        } catch (err) {
            reportCommandError(err, command);
        }
    };
}

function reportCommandError(err: unknown, command: string) {
    // Handlers that already told the user (via Console.reportError) are only logged,
    // so a single failure does not stack up two notifications.
    if (Console.isReported(err)) {
        Console.log(`${command}: ${errorText(err)}`);
        return;
    }
    Console.reportError(err, command);
}

function initCommand(commandDefinition: CommandDefinition): vscode.Disposable[] {

    const dispose: vscode.Disposable[] = []

    for (const command in commandDefinition) {
        if (commandDefinition.hasOwnProperty(command)) {
            dispose.push(vscode.commands.registerCommand(command, commandWrapper(commandDefinition, command)))
        }
    }

    return dispose;
}

// refrences
// - when : https://code.visualstudio.com/docs/getstarted/keybindings#_when-clause-contexts
