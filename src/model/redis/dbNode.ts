import { Constants, ModelType } from "@/common/constants";
import { Util } from "@/common/util";
import { Node } from "@/model/interface/node";
import * as path from "path";
import * as vscode from "vscode";
import { ThemeColor, ThemeIcon } from "vscode";
import KeyNode from "./keyNode";
import RedisBaseNode from "./redisBaseNode";
import { RedisFolderNode } from "./folderNode";
import { InfoNode } from "../other/infoNode";
// import { Console } from "console";
import { Console } from "../../common/Console";

export class DbNode extends RedisBaseNode {

    contextValue = ModelType.REDIS_FOLDER;

    readonly iconPath: string | vscode.ThemeIcon = path.join(Constants.RES_PATH, `icon/database-container.svg`);

    constructor(readonly info: any, readonly parent: RedisBaseNode) {
        super('db' + info.name)
        // this.info = info;
        this.parent = parent;
        this.contextValue = ModelType.REDIS_DB;
        this.iconPath = new vscode.ThemeIcon("database", new vscode.ThemeColor("dropdown.foreground"));
        this.init(parent)
        this.database = info.name;
        this.description = info.keys ? `(${info.keys})` : "";
        this.level = parent.hasOwnProperty('level') ? parent.level + 1 : 0
    }

    // async getChildren(): Promise<Node[]> {
    //     const client = await this.getClient()
    //     Console.log(this.database)
        
    //     // debugger
    //     let keys: string[] = await client.keys("*")
    //     Console.log("dbNodeGetChildren" + JSON.stringify(keys))
    //     let list = RedisFolderNode.buildChilds(this, keys);
    //     Console.log(JSON.stringify(list))
    //     return list;
    // }

    async getChildren(initialCall: boolean = true): Promise<Node[]> {  
      // Console.log("$$$$$$$$$" + initialCall)
      if (initialCall || !this.keyList || this.keyList.length === 0) {  
          this.currentCursor = 0;  
          this.currentTemp = {};  
          this.keyList = await this.getKeyList();
      }  

      let children = await RedisFolderNode.buildChilds(this, this.keyList);  
    
      if (this.hasLeftData() && children.length === 0) {  
          let message = this.contextValue === "redisFolder" ? vscode.l10n.t("Folder empty") : vscode.l10n.t("Db empty");  
          // children.unshift(new InfoNode(message));  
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
      this.keyList.push(...list);
      this.provider.reload(this);
    }

}
