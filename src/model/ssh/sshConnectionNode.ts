import { Constants } from "@/common/constants";
import { SSHConfig } from "@/model/interface/sshConfig";
import { ForwardService } from "@/service/ssh/forward/forwardService";
import { TerminalService } from "@/service/ssh/terminal/terminalService";
import { XtermTerminal } from "@/service/ssh/terminal/xtermTerminalService";
import * as path from "path";
import * as vscode from "vscode";
import { Node } from "../interface/node";
import { FileTreeClient, FileTreeEntry, FileTreeProfile } from "../fileTree/fileTree";
import { FileTreeConnectionNode } from "../fileTree/fileTreeConnectionNode";
import { FileTreeFolderNode } from "../fileTree/fileTreeNodes";
import { createSshFileTreeClient, SSH_PROFILE } from "../fileTree/sshFileTreeClient";

/**
 * An SSH host: its file tree is the SFTP session, and the connection node also opens a
 * terminal and port forwards, which no other share type has.
 */
export class SSHConnectionNode extends FileTreeConnectionNode {

    public iconPath: string | vscode.ThemeIcon = new vscode.ThemeIcon("terminal");
    private readonly terminalService: TerminalService = new XtermTerminal();
    private readonly forwardService = new ForwardService();

    constructor(readonly key: string, parent: Node, readonly sshConfig: SSHConfig) {
        super(key, parent);
        // A connection saved from the form has host/port/user at the top level and no nested
        // ssh object, so Node.init left this.ssh undefined. Everything downstream reads
        // node.ssh - the login, the terminal, the forwards - and the first click died on
        // "cannot set properties of undefined" before it opened anything.
        this.ssh = sshConfig;
    }

    protected get ownProfile(): FileTreeProfile {
        return SSH_PROFILE;
    }

    protected async openClient(): Promise<FileTreeClient> {
        return createSshFileTreeClient(this.sshConfig);
    }

    protected labelOf(): string {
        // the constructor parameter property is assigned after super(), and the label is
        // built during it, so this reads the fields the node copied from the saved record
        const user = this.user || this.sshConfig?.username;
        const host = this.host || this.sshConfig?.host;
        return `${user}@${host}`;
    }

    public openTerminal(): void {
        this.terminalService.openMethod(this.sshConfig);
    }

    public openInTeriminal(folderPath: string = SSH_PROFILE.rootPath): void {
        this.terminalService.openPath(this.sshConfig, folderPath);
    }

    /** SSH folders are SshFolderNode: they add "open a terminal here". */
    protected createFolderNode(entry: FileTreeEntry, parentPath: string): FileTreeFolderNode {
        return sshFolderNode(entry, this, parentPath);
    }

    public startSocksProxy(): void {
        const exec = require("child_process").exec;
        if (this.sshConfig.privateKeyPath) {
            exec(`cmd /c start ssh -i ${this.sshConfig.privateKeyPath} -qTnN -D 127.0.0.1:1080 root@${this.sshConfig.host}`);
        } else {
            exec(`cmd /c start ssh -qTnN -D 127.0.0.1:1080 root@${this.sshConfig.host}`);
        }
    }

    public fowardPort(): void {
        this.forwardService.createForwardView(this.sshConfig);
    }

}

function sshFolderNode(entry: FileTreeEntry, parent: Node, parentPath: string): FileTreeFolderNode {
    return new SshFolderNode(entry.name, parent, entry, parentPath);
}

/** A folder on the SSH host: the same as any folder, plus "open a terminal here". */
export class SshFolderNode extends FileTreeFolderNode {

    constructor(name: string, parent: Node, entry: FileTreeEntry, parentPath: string) {
        super(name, parent, entry, parentPath);
        if (String(name).toLowerCase() === "home") {
            this.iconPath = path.join(Constants.RES_PATH, "ssh/folder-core.svg");
        }
    }

    protected createFolderNode(entry: FileTreeEntry, parentPath: string): FileTreeFolderNode {
        return sshFolderNode(entry, this, parentPath);
    }

    public openInTeriminal(): void {
        this.treeRootOf().openInTeriminal(this.folderPath);
    }

    /** The connection this folder belongs to, for the terminal commands. */
    private treeRootOf(): SSHConnectionNode {
        if (this.parent instanceof SSHConnectionNode) {
            return this.parent;
        }
        if (this.parent instanceof SshFolderNode) {
            return this.parent.treeRootOf();
        }
        // a folder is always built under a folder or the connection, so this is the root
        return this.parent as unknown as SSHConnectionNode;
    }
}
