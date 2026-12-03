import { Constants, ModelType } from "@/common/constants"
import { Util } from "@/common/util"

import * as path from "path";

import KeyNode from "./keyNode"
import { Node } from "@/model/interface/node"
import RedisBaseNode from "./redisBaseNode"

import { InfoNode } from "../other/infoNode"
import { RedisMoreNode } from "./moreNode"
import { groupKeys, isFolder } from "./redisFolders"
import * as vscode from "vscode";

export class RedisFolderNode extends RedisBaseNode {
    contextValue = ModelType.REDIS_FOLDER;
    readonly iconPath = path.join(Constants.RES_PATH, `image/redis_folder.svg`);
    // readonly iconPath =new ThemeIcon("folder")
    constructor(readonly label: string, readonly childens: string[], readonly parent: RedisBaseNode) {
        super(label)
        this.init(parent)
        this.pattern = label
        this.level = parent.hasOwnProperty('level') ? parent.level + 1 : 0
    }

    public async getChildren(force: boolean = false): Promise<Node[]> {
        if (force || !this.keyList || this.keyList.length === 0) {
            this.keyList = await this.getKeyList(true)
        }
        const children: Node[] = RedisFolderNode.buildChilds(this, this.keyList!)
        // the folder holds more keys than one page: offer the rest instead of hiding them
        if (this.canLoadMore()) {
            children.push(new RedisMoreNode(this))
        }
        return children
    }

    public async getNextPage(): Promise<void> {
        const list = await this.getKeyList(false)
        this.keyList = [...(this.keyList || []), ...list]
        this.provider?.reload(this)
    }

    public static buildChilds(parent: RedisBaseNode, keys: string[]) {
        if (!keys) return [new InfoNode(vscode.l10n.t('no data'))];
        // deeper than two levels the tree stops splitting: the keys are shown as they are
        if (parent.level > 2) {
            return [];
        }
        return groupKeys(keys, parent.level).map((group) => {
            if (isFolder(group)) {
                return new RedisFolderNode(group.prefix, group.keys, parent)
            }
            return new KeyNode(group.keys[0], group.prefix, parent)
        })
    }

    public async delete() {
        Util.confirm(vscode.l10n.t(`Are you sure you want to delete folder {0} ? `, this.label), async () => {
            const client = (await this.getClient())!;
            for (const child of this.childens) {
                await client.del(child) 
            }
            this.provider?.reload()
        })
    }

}

