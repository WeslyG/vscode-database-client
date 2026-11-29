import { Constants, ModelType } from "@/common/constants"

import { Node } from "@/model/interface/node"
import * as path from "path";
import * as vscode from "vscode";

import RedisBaseNode from "./redisBaseNode"
import { RedisFolderNode } from "./folderNode"
import { RedisMoreNode } from "./moreNode"

export class DbNode extends RedisBaseNode {

    contextValue = ModelType.REDIS_FOLDER;

    readonly iconPath: string | vscode.ThemeIcon = path.join(Constants.RES_PATH, `icon/database-container.svg`);

    constructor(readonly info: { name: number | string; keys?: number | string }, readonly parent: RedisBaseNode) {
        super('db' + info.name)
        // parent arrives as a parameter property; assigning it again here did nothing
        this.contextValue = ModelType.REDIS_DB;
        this.iconPath = new vscode.ThemeIcon("database", new vscode.ThemeColor("dropdown.foreground"));
        this.init(parent)
        this.database = info.name as unknown as string;
        this.description = info.keys ? `(${info.keys})` : "";
        this.level = parent.hasOwnProperty('level') ? parent.level + 1 : 0
    }


    async getChildren(force: boolean = false): Promise<Node[]> {
      // the tree asks for the children on every expansion; a cached page is what makes
      // "load more" survive that. Only an explicit refresh (getChildren(true)) rescans.
      if (force || !this.keyList || this.keyList.length === 0) {
          this.currentCursor = 0;
          this.currentTemp = {};
          this.keyList = await this.getKeyList(true);
      }

      const children: Node[] = await RedisFolderNode.buildChilds(this, this.keyList!);
      // a database can hold more keys than one SCAN page: say so instead of pretending
      // the list is complete
      if (this.canLoadMore()) {
          children.push(new RedisMoreNode(this));
      }

      return children;
    }

    async filter(): Promise<void> {
      const pattern = await vscode.window.showInputBox({
          prompt: 'pattern',
          value: this.pattern,
      });
      if (pattern === undefined) {
          return;
      }
      this.currentCursor = 0;
      this.pattern = pattern || '';
      this.keyList = null;

      this.refresh();
  }

    async openTerminal() {
      this.parent.openTerminal.call(this);
    }

    async getNextPage() {
      const list = await this.getKeyList(false);
      this.keyList = [...(this.keyList || []), ...list];
      this.provider?.reload(this);
    }

}
