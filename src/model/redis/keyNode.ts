import { Constants, ModelType } from "@/common/constants";
import { Util } from "@/common/util";
import { ViewManager } from "@/common/viewManager";
import { Node } from "@/model/interface/node";
import * as path from "path";
import { ThemeIcon, TreeItemCollapsibleState } from "vscode";
import RedisBaseNode from "./redisBaseNode";
import { addKeyMember, readKeyDetail, removeKeyMember, setKeyString } from "./redisKeyValue";
import * as vscode from "vscode";

export default class KeyNode extends RedisBaseNode {

    readonly contextValue = ModelType.REDIS_KEY;
    readonly iconPath = new ThemeIcon("key");
    readonly iconDetailPath = path.join(Constants.RES_PATH, `icon/redis.svg`);
    constructor(readonly label: string, readonly prefix: string, readonly parent: Node) {
        super(label);
        this.init(parent)
        this.collapsibleState = TreeItemCollapsibleState.None
        if (Util.supportColorIcon()) {
            this.iconPath = new ThemeIcon("key", new ThemeIcon('charts.yellow'))
        }
        this.command = {
            title: vscode.l10n.t('View Key Detail'),
            command: 'dbclient.redis.key.detail',
            arguments: [this]
        }
    }

    async getChildren(): Promise<RedisBaseNode[]> {
        return [];
    }

    public async delete() {
        Util.confirm(vscode.l10n.t(`Are you sure you want to delete key {0} ? `, this.label), async () => {
            const client = (await this.getClient())!;
            await client.del(this.label)
            this.provider?.reload()
        })
    }


    /**
     * The key changed under the tree: refresh the node that lists it, so the explorer
     * shows the new name or drops a deleted key without the user pressing refresh.
     */
    private refreshParent(): void {
        this.provider?.reload(this.parent)
    }

    public async detail() {

        const client = (await this.getClient())!;
        const type = await client.type(this.label)
        const title = `${type}:${this.label}`;

        ViewManager.createWebviewPanel({
            path: "app", splitView: false, title, type: "Info", singlePage: true,
            iconPath: this.iconDetailPath,
            eventHandler: async (handler) => {
                handler.on("init", () => {
                    handler.emit("route", 'keyView')
                }).on("route-keyView", async () => {
                    handler.panel.title = title
                    handler.emit("detail", await readKeyDetail(client, this.label))
                }).on("refresh", async () => {
                    // re-read into the same panel: detail() opens a new one, so the reload
                    // button used to leave the old tab behind with stale contents
                    handler.emit("detail", await readKeyDetail(client, this.label))
                }).on<{ key: { type: string; name: string; content: string } }>("update", async (content) => {
                    // only a string has a value to replace; the other types are edited by member
                    if (content.key.type === 'string') {
                        await setKeyString(client, content.key.name, content.key.content)
                        handler.emit("msg", `Update key ${content.key.name} to new value success!`)
                    }
                }).on<{ key: { name: string; newName: string } }>("rename", async (content) => {
                    await client.rename(content.key.name, content.key.newName)
                    // the key is listed under a new name now
                    this.refreshParent()
                    const detail = await readKeyDetail(client, content.key.newName)
                    handler.panel.title = `${detail.res.type}:${content.key.newName}`
                    handler.emit("detail", detail)
                }).on<{ key: { name: string } }>("del", async (content) => {
                    await client.del(content.key.name)
                    this.refreshParent()
                    // the page has nothing left to show
                    handler.panel.dispose()
                }).on<{ key: { name: string; ttl: number } }>("ttl", async (content) => {
                    await client.expire(content.key.name, content.key.ttl)
                    handler.emit("msg", `Change TTL for key:${content.key.name} success!`)
                }).on<{ key: string; value: string }>("add", async content => {
                    // the writes are awaited: a refresh emitted before them showed the old
                    // contents, and a failure was swallowed. lpush takes values only - the 0
                    // that used to be passed became an element of the list.
                    await addKeyMember(client, type, this.label, content)
                    handler.emit("refresh")
                }).on<string | { key: string }>("deleteLine", async content => {
                    const key = typeof content === "string" ? content : content.key;
                    await removeKeyMember(client, type, this.label, key)
                    handler.emit("refresh")
                })
            }
        })

    }

}
