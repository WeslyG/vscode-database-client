import { CodeCommand } from '@/common/constants';
import { ClientManager } from '@/service/ssh/clientManager';
import * as path from 'path';
import * as vscode from 'vscode';
import { SSHConfig } from '../interface/sshConfig';
import { readFileSync, renameSync, writeFileSync } from "fs";
import { GlobalState } from '@/common/state';

export default class ConnectionProvider  {
    public static tempRemoteMap = new Map<string, { cate:string, remote: string, sshConfig: SSHConfig }>()

    constructor() {
        vscode.workspace.onDidSaveTextDocument(async e => {
            const tempPath = path.resolve(e.fileName);
            const data = ConnectionProvider.tempRemoteMap.get(tempPath)
            if (data) {
                switch (data.cate) {
                    case 'sftp':
                        this.saveFile(tempPath, data.remote, data.sshConfig)
                        break;
                    default:
                        break;
                }
                
            }
        })
    }

    async saveFile(tempPath: string, remotePath: string, sshConfig: SSHConfig) {
        const { sftp } = await ClientManager.getSSH(sshConfig)
        sftp.fastPut(tempPath, remotePath, async (err) => {
            if (err) {
                vscode.window.showErrorMessage(err.message)
            } else {
                vscode.commands.executeCommand(CodeCommand.Refresh)
                vscode.window.showInformationMessage(vscode.l10n.t("Update to remote success!"))
            }
        })
    }

}