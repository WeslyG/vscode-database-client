import { Node } from "@/model/interface/node";
import { S3ListResult, S3ObjectSummary, formatS3Error } from "@/service/connect/s3Connection";
import * as path from "path";
import * as vscode from "vscode";
import { S3BaseNode } from "./s3BaseNode";

/**
 * A node whose children are the objects under a prefix - a bucket (prefix "") and a folder (a real
 * prefix) differ in what they are called and in nothing else.
 *
 * Both used to carry their own copy of listing, uploading and creating a folder; the copies drifted
 * (the bucket's upload ignored the prefix because it has none, which was correct but looked like a
 * bug). The children are built by the subclass, because a bucket's children are folders and objects
 * and importing those here would make the three modules import each other.
 */
export abstract class S3PrefixNode extends S3BaseNode {
    constructor(readonly bucketName: string, readonly prefix: string, key: string, parent: Node) {
        super(key);
        this.init(parent);
        this.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
    }

    protected abstract createFolderNode(prefix: string): Node;
    protected abstract createObjectNode(object: S3ObjectSummary): Node;

    async getChildren(): Promise<Node[]> {
        try {
            const connection = await this.getS3Connection();
            const result = await connection.listObjects(this.bucketName, this.prefix);
            const children = this.buildChildren(result);
            return children.length ? children : this.emptyInfo();
        } catch (error) {
            return this.infoOnError("List objects", error);
        }
    }

    private buildChildren(result: S3ListResult): Node[] {
        const byLabel = (left: Node, right: Node) => String(left.label).localeCompare(String(right.label));
        const folders = result.prefixes.map((entry) => this.createFolderNode(entry.prefix)).sort(byLabel);
        const objects = result.objects.map((object) => this.createObjectNode(object)).sort(byLabel);
        return ([] as Node[]).concat(folders).concat(objects);
    }

    public async upload(): Promise<void> {
        const uri = await vscode.window.showOpenDialog({
            canSelectFiles: true,
            canSelectMany: false,
            canSelectFolders: false,
            openLabel: "Select Upload Path",
        });
        if (!uri || !uri[0]) return;
        try {
            const targetPath = uri[0].fsPath;
            const key = `${this.prefix}${path.basename(targetPath)}`;
            const connection = await this.getS3Connection();
            await connection.uploadObject(this.bucketName, key, targetPath);
            vscode.window.showInformationMessage(`Upload ${key} success.`);
            await this.refreshNode();
        } catch (error) {
            vscode.window.showErrorMessage(`Upload object failed: ${formatS3Error(error)}`);
        }
    }

    public async newFolder(): Promise<void> {
        const input = await vscode.window.showInputBox({ prompt: "Folder name" });
        const folder = String(input || "").replace(/^\/+|\/+$/g, "");
        if (!folder) return;
        try {
            const connection = await this.getS3Connection();
            await connection.createFolder(this.bucketName, `${this.prefix}${folder}`);
            await this.refreshNode();
        } catch (error) {
            vscode.window.showErrorMessage(`Create folder failed: ${formatS3Error(error)}`);
        }
    }
}
