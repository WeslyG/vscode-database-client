import { FTPConnection } from "@/service/connect/ftpConnection";
import { ConnectionManager } from "@/service/connectionManager";
import * as vscode from "vscode";
import { FileTreeClient } from "../fileTree/fileTree";
import { FileTreeConnectionNode } from "../fileTree/fileTreeConnectionNode";
import { createFtpFileTreeClient, FTP_PROFILE } from "../fileTree/ftpFileTreeClient";
import { FileTreeProfile } from "../fileTree/fileTree";

/** An FTP server: the root of the tree is the login directory. */
export class FTPConnectionNode extends FileTreeConnectionNode {

    public iconPath: string | vscode.ThemeIcon = new vscode.ThemeIcon("server");

    protected get ownProfile(): FileTreeProfile {
        return FTP_PROFILE;
    }

    protected async openClient(): Promise<FileTreeClient> {
        const connection = await ConnectionManager.getConnection(this) as FTPConnection;
        return createFtpFileTreeClient(connection, this.getConnectId());
    }

    protected descriptionOf(): string {
        return "";
    }
}
