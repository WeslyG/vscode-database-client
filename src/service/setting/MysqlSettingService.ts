import * as vscode from "vscode";
import * as fs from "fs";
import process = require('process');
import { SettingService } from "./settingService";

export class MysqlSettingService implements SettingService {
    private x64 = "C:\\Program Files\\MySQL";
    private x86 = "C:\\Program Files (x86)\\MySQL";
    public open() {
        if (!process.platform.match(/win/ig)) {
            vscode.window.showErrorMessage(vscode.l10n.t("Only supported on Windows."));
            return;
        }
        let isOpen = this.check(this.x86);
        if (!isOpen) {
            isOpen = this.check(this.x64);
            if (!isOpen) {
                vscode.window.showErrorMessage(vscode.l10n.t("Cannot find MySQL settings on this machine."));
            }
        }
    }

    private check(param: string): boolean {
        for (const fileName of fs.readdirSync(param)) {
            const serverPath = param + "\\" + fileName;
            if (fs.statSync(serverPath).isDirectory()) {
                vscode.workspace.openTextDocument(vscode.Uri.file(`${serverPath}\\my.ini`)).then((doc) => {
                    vscode.window.showTextDocument(doc);
                });
                return true;
            }
        }
        return false;
    }


}