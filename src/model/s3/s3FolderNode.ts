import { Confirm, ModelType } from "@/common/constants";
import { Util } from "@/common/util";
import { Node } from "@/model/interface/node";
import { S3ObjectSummary, formatS3Error } from "@/service/connect/s3Connection";
import * as vscode from "vscode";
import { S3ObjectNode } from "./s3ObjectNode";
import { S3PrefixNode } from "./s3PrefixNode";

export class S3FolderNode extends S3PrefixNode {
    public contextValue: string = ModelType.S3_FOLDER;
    public iconPath: string | vscode.ThemeIcon = new vscode.ThemeIcon("folder");

    constructor(readonly bucketName: string, readonly prefix: string, parent: Node) {
        super(bucketName, prefix, prefix, parent);
        this.label = this.getDisplayName(prefix);
        this.description = prefix;
    }

    private getDisplayName(prefix: string): string {
        const trimmed = prefix.replace(/\/$/, "");
        const parts = trimmed.split("/").filter(Boolean);
        return parts.length ? `${parts[parts.length - 1]}/` : prefix;
    }

    protected createFolderNode(prefix: string): Node {
        return new S3FolderNode(this.bucketName, prefix, this);
    }

    protected createObjectNode(object: S3ObjectSummary): Node {
        return new S3ObjectNode(this.bucketName, object, this);
    }

    public async delete(): Promise<void> {
        const choice = await vscode.window.showQuickPick([Confirm.YES, Confirm.NO], { canPickMany: false });
        if (choice !== Confirm.YES) return;
        try {
            const connection = await this.getS3Connection();
            await connection.deleteObject(this.bucketName, this.prefix);
            await this.refreshParent();
        } catch (error) {
            vscode.window.showErrorMessage(`Delete object failed: ${formatS3Error(error)}`);
        }
    }

    public copyName(): void {
        Util.copyToBoard(this.prefix);
    }
}
