import { ModelType } from "@/common/constants"
import { Node } from "@/model/interface/node"
import { ThemeIcon } from "vscode"
import * as vscode from "vscode"
import RedisBaseNode from "./redisBaseNode"

/**
 * A keyspace is not a list: it can hold millions of keys, and SCAN answers a page at a
 * time. The tree shows one page and this row, which asks for the next one - drawing every
 * key of a large database would stall the extension host and mean nothing to the user.
 */
export class RedisMoreNode extends Node {

    contextValue = ModelType.REDIS_MORE;
    readonly iconPath = new ThemeIcon("ellipsis");

    constructor(readonly parent: RedisBaseNode) {
        super(vscode.l10n.t("Load more"))
        this.init(parent)
        this.description = `${parent.keyList?.length || 0}`
        this.collapsibleState = 0
        this.command = {
            title: vscode.l10n.t("Load more"),
            command: 'dbclient.redis.more',
            arguments: [this]
        }
    }

    public async getChildren(): Promise<Node[]> {
        return []
    }

    public async getNextPage(): Promise<void> {
        await this.parent.getNextPage()
    }
}
