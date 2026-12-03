import { Console } from "@/common/Console"
import { ConfigKey, Constants, ModelType } from "@/common/constants"
import { Global } from "@/common/global"
import { Util } from "@/common/util"
import { ViewManager } from "@/common/viewManager"
import { CommandKey, Node } from "@/model/interface/node"
import { NodeUtil } from "@/model/nodeUtil"
import * as path from "path";
import * as vscode from "vscode";

import RedisBaseNode from "./redisBaseNode"
import { DbNode } from "./dbNode"
var commandExistsSync = require('command-exists').sync;

export class RedisConnectionNode extends RedisBaseNode {

    contextValue = ModelType.REDIS_CONNECTION;
    // the old asset was a WebP file named .png, which VS Code cannot decode as an icon and
    // drew as nothing: every key-value connection had a blank square
    iconPath: string | vscode.ThemeIcon = path.join(Constants.RES_PATH, `icon/redis.svg`);
    dbCount: number = 16

    constructor(readonly key: string, readonly parent: Node) {
        super(key)
        this.init(parent)
        this.label = (this.usingSSH) ? `${this.ssh!.host}@${this.ssh!.port}` : `${this.host}@${this.port}`;
        if ( parent.name) {
            this.name = parent.name
            const preferName = Global.getConfig(ConfigKey.PREFER_CONNECTION_NAME, true)
            if (preferName) {
                this.label = parent.name;
            } else {
                this.description = parent.name;
            }
        }
        // a connection may name its own icon: the four Redis-compatible servers are told
        // apart by the logo of the product that is actually running
        const own = (parent as { iconPath?: unknown }).iconPath;
        if (typeof own === "string" && own.length) {
            this.iconPath = own;
        }
        if (this.disable) {
            this.collapsibleState = vscode.TreeItemCollapsibleState.None;
            this.description = (this.description||'') + " closed"
            return;
        }
    }

    async getDbList() {  
        try {
            const connection = await this.getRedisConnection();
            // A cluster has no numbered databases and no single keyspace: every master
            // owns a range of slots, so the tree shows one db0 and the keys are listed
            // from all masters at once.
            if (connection?.isCluster) {
                this.dbCount = 1;
                let keys = 0;
                try {
                    keys = (await connection!.scanKeys("*", 10000)).length;
                } catch (error) {
                    Console.error(error);
                }
                return { 0: { name: 0, keys } };
            }
            const client = (await this.getClient())!;

            const [keyspaceStr, dbs] = await Promise.all([
                client.info('keyspace'),
                client.config('GET', 'databases')
            ]);
            this.dbCount = parseInt(dbs[1]);
            const listData: Record<number, { name: number; keys: number }> = {};
            const keyspace = this.parseKeyspace(keyspaceStr);
            for (let i = 0; i < this.dbCount; i++) {
                const dbNumber = i;
                if (keyspace[`db${i}`]?.keys && keyspace[`db${i}`]?.keys > 0) {
                    listData[dbNumber] = {
                        name: i,
                        keys: keyspace[`db${i}`]?.keys || 0
                    };
                }
            }

            return listData;  
        } catch (error) {  
            Console.error(error);  
            return {};  
        }  
    }

    private parseKeyspace(str: string) {
        const result = Object.create(null);
        const lines = str.split('\r\n');
        lines.shift();
        lines.pop();
        lines.forEach(e => {
            const [name, info] = e.split(':') as [string, string];
            result[name] = Object.create(null);
            info.split(',').forEach(e => {
                const key = e.split('=') as [string, string];
                result[name][key[0]] = key[1];
            });
        });
        return result;
    }

    async getChildren(): Promise<Node[]> {  
        const dbList = await this.getDbList();  
      
        const databases = Array(this.dbCount)  
            .fill(0)  
            .map((_, index) => {  
                const dbInfo = dbList[index] || { name: index, keys: "0" };  
      
                return  this.database === `${index}` || dbList[index]  
                    ? dbInfo  
                    : null;
            })  
            .filter(dbInfo => dbInfo !== null);  
      
        if (databases.length === 0) {  
            return [new DbNode({ name: "0", keys: "0" }, this)];  
        }  
      
        return databases.map(dbInfo => new DbNode(dbInfo, this));  
    }

    async openTerminal(): Promise<void> {
        if (!this.password && commandExistsSync('redis-cli')) {
            super.openTerminal();
            return;
        }
        const client = (await this.getClient())!
        ViewManager.createWebviewPanel({
            splitView: true, title: `${this.host}@${this.port}`, preserveFocus: false,
            iconPath: {
                light: Util.getExtPath("image", "terminal_light.png"),
                dark: Util.getExtPath("image", "terminal_dark.svg"),
            }, path: "app",
            eventHandler: (handler) => {
                handler.on("init", () => {
                    handler.emit("route", 'terminal')
                }).on("route-terminal", async () => {
                    handler.emit("config", NodeUtil.removeParent(this))
                }).on<string>("exec", async (content) => {
                    if (!content) {
                        return;
                    }
                    const splitCommand: string[] = content.replace(/ +/g, " ").split(' ')
                    const command = splitCommand.shift()!
                    const reply = await client.call(command, ...splitCommand)
                    handler.emit("result", reply)
                }).on("exit", () => {
                    handler.panel.dispose()
                })
            }
        })
    }

    async showStatus(): Promise<void> {
        const client = (await this.getClient())!
        client.info((err, reply) => {
            ViewManager.createWebviewPanel({
                title: vscode.l10n.t("Redis Server Status"), splitView: false,
                path: "app",
                eventHandler: (handler) => {
                    handler.on("init", () => {
                        handler.emit("route", 'redisStatus')
                    }).on("route-redisStatus", async () => {
                        handler.emit("info", reply)
                    })
                }
            })
        })
    }

    public copyName() {
        Util.copyToBoard(this.host)
    }

    public async deleteConnection(context: vscode.ExtensionContext) {

        Util.confirm(vscode.l10n.t(`Are you sure you want to Delete Connection {0} ? `, this.label), async () => {
            this.indent({ command: CommandKey.delete })
        })

    }

}

