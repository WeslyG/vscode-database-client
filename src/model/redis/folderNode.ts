import { Constants, ModelType } from "@/common/constants"
import { Util } from "@/common/util"

import * as path from "path";

import KeyNode from "./keyNode"
import { Node } from "@/model/interface/node"
import RedisBaseNode from "./redisBaseNode"

import { InfoNode } from "../other/infoNode"
import { RedisMoreNode } from "./moreNode"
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
        const prefixMap: { [key: string]: string[] } = {}
        if (parent.level <= 2) {
            for (const key of keys.sort()) {
                let prefix = key.split(":")[parent.level - 1];

                if (!prefixMap[prefix]) prefixMap[prefix] = []
                prefixMap[prefix].push(key)
            }   
        }

        return Object.keys(prefixMap).map((prefix: string) => {
            if (prefixMap[prefix].length > 1) {
                return new RedisFolderNode(prefix, prefixMap[prefix], parent)
            } else {
                return new KeyNode(prefixMap[prefix][0], prefix, parent)
            }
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

