import { Constants } from "@/common/constants";
import { sharePathOf, SmbConnection } from "@/service/connect/smbConnection";
import { ConnectionManager } from "@/service/connectionManager";
import * as path from "path";
import * as vscode from "vscode";
import { Node } from "../interface/node";
import { FileTreeClient, FileTreeProfile } from "../fileTree/fileTree";
import { FileTreeConnectionNode } from "../fileTree/fileTreeConnectionNode";
import { createSmbFileTreeClient, SMB_PROFILE } from "../fileTree/smbFileTreeClient";

/**
 * One share of one server: the share name is the connection's "database" field, so two shares
 * of the same host are two connections.
 */
export class SmbConnectionNode extends FileTreeConnectionNode {

    public iconPath: string | vscode.ThemeIcon = path.join(Constants.RES_PATH, "icon/smb.svg");

    protected get ownProfile(): FileTreeProfile {
        return SMB_PROFILE;
    }

    protected async openClient(): Promise<FileTreeClient> {
        const connection = await ConnectionManager.getConnection(this) as SmbConnection;
        return createSmbFileTreeClient(connection, this.getConnectId());
    }

    protected descriptionOf(): string {
        return this.database || "";
    }

    constructor(key: string, parent: Node) {
        super(key, parent);
        const lines = [sharePathOf(this)];
        if (this.domain) {
            lines.push(this.domain);
        }
        this.tooltip = lines.join("\n");
    }
}
