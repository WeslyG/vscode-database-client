import { ConfigKey } from "@/common/constants";
import { Global } from "@/common/global";
import { Util } from "@/common/util";
import * as vscode from "vscode";
import { CommandKey, Node } from "../interface/node";
import { FileTreeBaseNode } from "./fileTreeBaseNode";

/**
 * The root of a file tree: the saved connection. It carries the label, the open/closed state
 * and the reachability badge, and it is the only node that knows how to build the transport.
 *
 * Everything below it - listing, the four actions, the messages - comes from FileTreeBaseNode,
 * so a share type is: a profile, a client and this class.
 */
export abstract class FileTreeConnectionNode extends FileTreeBaseNode {

    public contextValue: string;

    constructor(readonly key: string, parent: Node) {
        super(key);
        this.attachTo(parent);
        this.contextValue = this.profile.connectionContext;
        // the state Node.init derived is worthless here: it ran before the context value was
        // known, and a node whose context is unknown is not collapsible - which is exactly
        // how the row came out with no chevron and nothing to click
        this.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        this.label = this.labelOf();
        this.description = this.descriptionOf();
        this.cacheSelf();
        if (parent.name) {
            this.name = parent.name;
            if (Global.getConfig(ConfigKey.PREFER_CONNECTION_NAME, true)) {
                this.label = parent.name;
            } else {
                this.description = `${parent.name} ${this.description}`.trim();
            }
        }
        // a connection that was never opened is not "disable = false" but undefined, and it
        // still renders as closed - the same rule the database connections follow
        if (this.disable || this.disable === undefined) {
            this.collapsibleState = vscode.TreeItemCollapsibleState.None;
            this.description = `${this.description || ""} closed`.trim();
            // A closed row is not collapsible, so the only way to open it is a click, and the
            // command that turns a click into an open is attached in Node.init - which ran
            // before this row knew its context value and therefore skipped it. Without this
            // line a saved share that was never opened could not be opened at all: no chevron,
            // no command, nothing happens on click.
            this.command = { command: "dbclient.connection.open", title: vscode.l10n.t("Open Connection"), arguments: [this] };
            return;
        }
        this.applyAvailability();
    }

    async getChildren(): Promise<Node[]> {
        return this.listChildren(this.profile.rootPath);
    }

    public deleteConnection(_context: vscode.ExtensionContext): void {
        Util.confirm(vscode.l10n.t("Are you sure you want to Delete Connection {0}?", this.label), async () => {
            this.indent({ command: CommandKey.delete });
        });
    }

    /** What the row says: "user@host", "host@port", the share name below it. */
    protected labelOf(): string {
        return `${this.host}@${this.port}`;
    }

    protected descriptionOf(): string {
        return "";
    }
}
