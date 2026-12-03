import { CodeCommand } from '@/common/constants'
import { Console } from '@/common/Console'
import { SshSessions } from '@/service/ssh/sshSession'
import * as path from 'path';
import * as vscode from 'vscode';
import { SSHConfig } from '../interface/sshConfig'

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
        const sftp = await SshSessions.getSftp(sshConfig)
        sftp.fastPut(tempPath, remotePath, async (err) => {
            if (err) {
                Console.reportError(err, vscode.l10n.t("Update to remote failed"))
            } else {
                vscode.commands.executeCommand(CodeCommand.Refresh)
                vscode.window.showInformationMessage(vscode.l10n.t("Update to remote success!"))
            }
        })
    }

}