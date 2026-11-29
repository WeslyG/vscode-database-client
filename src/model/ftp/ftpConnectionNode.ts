import { CodeCommand, ConfigKey, ModelType } from "@/common/constants"
import { FileManager, FileModel } from "@/common/filesManager"
import { Global } from "@/common/global"
import { Util } from "@/common/util"
import * as Client from '@/model/ftp/lib/connection';
import * as path from "path";
import * as vscode from "vscode";
import { TreeItemCollapsibleState } from "vscode"
import { CommandKey, Node } from "../interface/node"
import { InfoNode } from "../other/infoNode"
import { FtpBaseNode } from "./ftpBaseNode"
import { FTPFileNode } from "./ftpFileNode"
export class FTPConnectionNode extends FtpBaseNode {

    fullPath: string = "/";
    contextValue = ModelType.FTP_CONNECTION
    constructor(readonly key: string, readonly parent: Node, private file?: Client.ListingElement) {
        super(key);
        this.contextValue = this.file ? ModelType.FTP_FOLDER : ModelType.FTP_CONNECTION;
        this.init(parent)
        if (this.file) {
            this.iconPath = new vscode.ThemeIcon("folder");
        } else {
            this.iconPath = new vscode.ThemeIcon("server");
        }
        if (this.contextValue == ModelType.FTP_CONNECTION) {
            this.label = (this.usingSSH) ? `${this.ssh!.host}@${this.ssh!.port}` : `${this.host}@${this.port}`;
            if (parent.name) {
                this.name = parent.name
                const preferName = Global.getConfig(ConfigKey.PREFER_CONNECTION_NAME, true)
                if (preferName) {
                    this.label = parent.name;
                } else {
                    this.description = parent.name;
                }
            }
        } else {
            this.fullPath = (parent as FTPConnectionNode).fullPath + key + "/"
        }

        if (this.disable) {
            this.collapsibleState = TreeItemCollapsibleState.None;
            this.description = (this.description || '') + " closed"
        }

    }

    public async deleteConnection(context: vscode.ExtensionContext) {

        Util.confirm(vscode.l10n.t(`Are you sure you want to Delete Connection {0} ?`, this.label), async () => {
            this.indent({ command: CommandKey.delete })
        })

    }

    getChildren(): Promise<Node[]> {

        return new Promise((resolve, reject) => {
            void (async () => {
                try {
                    const client = await this.getClient()
                    client.list(this.fullPath, (err, list) => {
                        if (err) {
                            resolve([new InfoNode(err.message)]);
                        } else if (list.length == 0) {
                            resolve([new InfoNode(vscode.l10n.t("There are no files in this folder."))]);
                        } else {
                            resolve(this.build(list))
                        }
                    });
                } catch (error) {
                    reject(error)
                }
            })().catch(reject);
        })

    }

    public copyIP() {
        Util.copyToBoard(this.host)
    }

    public newFile(): void {
        vscode.window.showInputBox().then(async input => {
            if (input) {
                const client = await this.getClient()
                const tempPath = await FileManager.record("temp/" + input, "", FileModel.WRITE);
                const targetPath = this.fullPath + "/" + input;
                client.put(tempPath, targetPath, err => {
                    if (err) {
                        vscode.window.showErrorMessage(err.message)
                    } else {
                        vscode.commands.executeCommand(CodeCommand.Refresh)
                    }
                })
            }
        })
    }

    public newFolder(): void {
        vscode.window.showInputBox().then(async input => {
            if (input) {
                const client = await this.getClient()
                client.mkdir(this.fullPath + "/" + input, err => {
                    if (err) {
                        vscode.window.showErrorMessage(err.message)
                    } else {
                        vscode.commands.executeCommand(CodeCommand.Refresh)
                    }
                })
            }
        })
    }

    upload(): void {
        vscode.window.showOpenDialog({ canSelectFiles: true, canSelectMany: false, canSelectFolders: false, openLabel: "Select Upload Path" })
            .then(async uri => {
                if (uri) {
                    const client = await this.getClient()
                    const targetPath = uri[0].fsPath;
                    const start = new Date()
                    vscode.window.showInformationMessage(`Start uploading ${targetPath}.`)
                    client.put(targetPath, this.fullPath + "/" + path.basename(targetPath), err => {
                        if (err) {
                            vscode.window.showErrorMessage(err.message)
                        } else {
                            vscode.window.showInformationMessage(`Upload ${this.fullPath} success, cost time: ${new Date().getTime() - start.getTime()}`)
                            vscode.commands.executeCommand(CodeCommand.Refresh)
                        }
                    })
                }
            })
    }

    delete(): void {
        vscode.window.showQuickPick(["YES", "NO"], { canPickMany: false }).then(async str => {
            if (str == "YES") {
                const client = await this.getClient()
                client.rmdir(this.fullPath, (err) => {
                    if (err) {
                        vscode.window.showErrorMessage(err.message)
                    } else {
                        vscode.commands.executeCommand(CodeCommand.Refresh)
                    }
                })
            }
        })
    }

    private build(list: Client.ListingElement[]): Node[] {

        const folderList: Node[] = []
        const fileList: Node[] = []
        // the listing parser knows files, folders and links; a character or block device
        // comes back without a name, and one such line in /dev was enough to throw out of
        // the whole branch and leave the folder empty
        list = list.filter(item => item.name)
        if (!this.showHidden) {
            list = list.filter(item => !item.name.startsWith("."))
        }

        for (const item of list) {
            if (item.type == "d") {
                folderList.push(new FTPConnectionNode(item.name, this, item))
            } else {
                fileList.push(new FTPFileNode(item.name, this, item))
            }
        }

        const result: Node[] = [];
        return result.concat(folderList.sort((a, b) => a.label.localeCompare(b.label)))
            .concat(fileList.sort((a, b) => a.label.localeCompare(b.label)));
    }

}