import { Constants, ModelType } from "@/common/constants"

import { Node } from "@/model/interface/node"
import * as path from "path";
import * as vscode from "vscode";

import RedisBaseNode from "./redisBaseNode"
import { RedisFolderNode } from "./folderNode"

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


    async getChildren(initialCall: boolean = true): Promise<Node[]> {  
      if (initialCall || !this.keyList || this.keyList.length === 0) {  
          this.currentCursor = 0;  
          this.currentTemp = {};  
          this.keyList = await this.getKeyList();
      }  

      let children = await RedisFolderNode.buildChilds(this, this.keyList!);  
    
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

      this.refresh();
  }

    hasLeftData() {
      for (let index in this.currentTemp) {
        if (this.currentTemp[index] != "0") {
          return !0;
        }
      }
      return !1;
    }
    async openTerminal() {
      this.parent.openTerminal.call(this);
    }

    async getNextPage() {
      let list = await this.getKeyList();
      this.keyList!.push(...list);
      this.provider?.reload(this);
    }

}
