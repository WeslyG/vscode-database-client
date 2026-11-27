import { Constants, ModelType, RedisType } from "@/common/constants";
import { Util } from "@/common/util";
import { ViewManager } from "@/common/viewManager";
import { Node } from "@/model/interface/node";
import * as path from "path";
import { ThemeIcon, TreeItemCollapsibleState } from "vscode";
import RedisBaseNode from "./redisBaseNode";
import * as vscode from "vscode";

export default class KeyNode extends RedisBaseNode {

    readonly contextValue = ModelType.REDIS_KEY;
    readonly iconPath = new ThemeIcon("key");
    readonly iconDetailPath = path.join(Constants.RES_PATH, `image/redis_connection.png`);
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


    public async detail() {

        const client = (await this.getClient())!;
        const type = await client.type(this.label)
        let content: unknown;
        switch (type) {
            case RedisType.string:
                content = await client.get(this.label)
                break;
            case RedisType.hash:
                const hall = await client.hgetall(this.label)
                content = Object.keys(hall).map(key => {
                    return { key, value: hall[key] }
                })
                break;
            case RedisType.list:
                // -1 is the last element; passing the length asked for one past the end
                content = await client.lrange(this.label, 0, -1)
                break;
            case RedisType.set:
                content = await client.smembers(this.label)
                break;
            case RedisType.zset: {
                // a sorted set is its scores: zrange alone drops them, which made a
                // leaderboard look like a plain set
                const withScores = await client.zrange(this.label, 0, -1, "WITHSCORES")
                const rows: Array<{ member: string; score: number }> = []
                for (let i = 0; i + 1 < withScores.length; i += 2) {
                    rows.push({ member: withScores[i], score: Number(withScores[i + 1]) })
                }
                content = rows
                break;
            }
            case RedisType.stream:
                content = await client.xrange(this.label, "-", "+", "COUNT", 100)
                break;
        }
        const title = `${type}:${this.label}`;

        ViewManager.createWebviewPanel({
            path: "app", splitView: false, title, type: "Info", singlePage: true,
            iconPath: this.iconDetailPath,
            eventHandler: async (handler) => {
                handler.on("init", () => {
                    handler.emit("route", 'keyView')
                }).on("route-keyView", async () => {
                    handler.panel.title = title
                    handler.emit("detail", {
                        res: {
                            content, type, name: this.label,
                            ttl: await client.ttl(this.label)
                        }
                    })
                }).on("refresh", () => {
                    this.detail()
                }).on<{ key: { type: string; name: string; content: string } }>("update", async (content) => {
                    switch (content.key.type) {
                        case 'string':
                            await client.set(content.key.name, content.key.content)
                            handler.emit("msg", `Update key ${content.key.name} to new value success!`)
                            break;
                    }
                }).on<{ key: { name: string; newName: string } }>("rename", async (content) => {
                    await client.rename(content.key.name, content.key.newName)
                    this.detail()
                }).on<{ key: { name: string } }>("del", async (content) => {
                    await client.del(content.key.name)
                }).on<{ key: { name: string; ttl: number } }>("ttl", async (content) => {
                    await client.expire(content.key.name, content.key.ttl)
                    handler.emit("msg", `Change TTL for key:${content.key.name} success!`)
                }).on<{ key: string; value: string }>("add", async content => {
                    // the writes are awaited: a refresh emitted before them showed the old
                    // contents, and a failure was swallowed. lpush takes values only - the 0
                    // that used to be passed became an element of the list.
                    switch (type) {
                        case RedisType.hash:
                            await client.hset(this.label, content.key, content.value)
                            break;
                        case RedisType.list:
                            await client.rpush(this.label, content.value)
                            break;
                        case RedisType.set:
                            await client.sadd(this.label, content.value)
                            break;
                        case RedisType.zset:
                            await client.zadd(this.label, 0, content.value)
                            break;
                    }
                    handler.emit("refresh")
                }).on<string | { key: string }>("deleteLine", async content => {
                    const key = typeof content === "string" ? content : content.key;
                    switch (type) {
                        case RedisType.hash:
                            await client.hdel(this.label, key)
                            break;
                        case RedisType.list:
                            await client.lrem(this.label, 0, key)
                            break;
                        case RedisType.set:
                            await client.srem(this.label, key)
                            break;
                        case RedisType.zset:
                            await client.zrem(this.label, key)
                            break;
                    }
                    handler.emit("refresh")
                })
            }
        })

    }

}