import { Confirm, Constants, ModelType } from "@/common/constants";
import { FileManager, FileModel } from "@/common/filesManager";
import { Util } from "@/common/util";
import { Node } from "@/model/interface/node";
import { S3ObjectSummary, formatS3Error } from "@/service/connect/s3Connection";
import * as path from "path";
import { extname } from "path";
import * as vscode from "vscode";
import { Progress } from "@/common/progress";
import { Console } from "@/common/Console";
import { S3BaseNode } from "./s3BaseNode";

import { formatBytes } from "@/common/formatBytes";
import { MAX_OPEN_BYTES, iconFor, openRefusalOf, presignedExpiryOf } from "./s3ObjectPolicy";

export class S3ObjectNode extends S3BaseNode {
    public contextValue: string = ModelType.S3_OBJECT;

    constructor(readonly bucketName: string, private object: S3ObjectSummary, parent: Node) {
        super(object.name);
        this.init(parent);
        this.label = object.name;
        this.collapsibleState = vscode.TreeItemCollapsibleState.None;
        this.description = `${formatBytes(object.size || 0)}${object.lastModified ? ` ${object.lastModified.toISOString()}` : ""}`;
        this.tooltip = object.key;
        this.iconPath = `${Constants.RES_PATH}/ssh/${iconFor(object.name)}`;
        this.command = {
            command: "dbclient.s3.object.open",
            arguments: [this],
            title: vscode.l10n.t("Open File"),
        };
    }

    public async getChildren(): Promise<Node[]> {
        return [];
    }

    public async open() {
        const refusal = openRefusalOf(this.object.name, this.object.size);
        if (refusal === "too-large") {
            vscode.window.showErrorMessage(vscode.l10n.t("Files larger than 10 MB cannot be opened."));
            return;
        }
        if (refusal === "blocked-type") {
            vscode.window.showErrorMessage(vscode.l10n.t(`Not support open {0} file!`, path.extname(this.object.name).toLowerCase()));
            return;
        }
        try {
            const connection = await this.getS3Connection();
            const content = await connection.getObjectBuffer(this.bucketName, this.object.key, MAX_OPEN_BYTES);
            const tempPath = await FileManager.record(`temp/${this.object.name}`, content as unknown as string, FileModel.WRITE);
            vscode.commands.executeCommand("vscode.open", vscode.Uri.file(tempPath));
        } catch (error) {
            vscode.window.showErrorMessage(`Open object failed: ${formatS3Error(error)}`);
        }
    }

    public async download() {
        const extName = extname(this.object.name)?.replace(".", "") || "*";
        const uri = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(this.object.name), filters: { Type: [extName] }, saveLabel: "Select Download Path" });
        if (!uri) return;
        try {
            const connection = await this.getS3Connection();
            Console.detail("s3 download", { bucket: this.bucketName, key: this.object.key, to: uri.fsPath, size: this.object.size });
            await Progress.runTransfer(
                vscode.l10n.t("Downloading {0} ({1})", this.object.name, formatBytes(this.object.size || 0)),
                (report) => connection.downloadObject(this.bucketName, this.object.key, uri.fsPath, report),
                { delayMs: 300 },
            );
            vscode.window.showInformationMessage(`Download ${this.object.key} success.`, "Open").then((action) => {
                if (action) vscode.commands.executeCommand("vscode.open", uri);
            });
        } catch (error) {
            Console.reportError(error, vscode.l10n.t("Download failed"));
        }
    }

    public async delete() {
        const choice = await vscode.window.showQuickPick([Confirm.YES, Confirm.NO], { canPickMany: false });
        if (choice !== Confirm.YES) return;
        try {
            const connection = await this.getS3Connection();
            await connection.deleteObject(this.bucketName, this.object.key);
            await this.refreshParent();
        } catch (error) {
            vscode.window.showErrorMessage(`Delete object failed: ${formatS3Error(error)}`);
        }
    }

    public async copyObject() {
        const targetBucketInput = await vscode.window.showInputBox({ prompt: "Target bucket", value: this.bucketName });
        const targetBucket = String(targetBucketInput || "").trim();
        if (!targetBucket) return;
        const targetKeyInput = await vscode.window.showInputBox({ prompt: "Target key", value: `${this.object.key}.copy` });
        const targetKey = String(targetKeyInput || "").trim();
        if (!targetKey) return;
        try {
            const connection = await this.getS3Connection();
            await connection.copyObject(this.bucketName, this.object.key, targetKey, targetBucket);
            vscode.window.showInformationMessage(`Copy object to ${targetBucket}/${targetKey} success.`);
        } catch (error) {
            vscode.window.showErrorMessage(`Copy object failed: ${formatS3Error(error)}`);
        }
    }

    public async createPresignedUrl() {
        const expiresInput = await vscode.window.showInputBox({ prompt: "Expires in seconds", value: "3600" });
        const expiresIn = presignedExpiryOf(expiresInput);
        if (expiresIn === undefined) {
            vscode.window.showErrorMessage("Create presigned URL failed: expires seconds must be between 1 and 604800.");
            return;
        }
        try {
            const connection = await this.getS3Connection();
            const url = await connection.createPresignedGetUrl(this.bucketName, this.object.key, expiresIn);
            Util.copyToBoard(url);
            vscode.window.showInformationMessage("Presigned URL copied to clipboard.");
        } catch (error) {
            vscode.window.showErrorMessage(`Create presigned URL failed: ${formatS3Error(error)}`);
        }
    }

    public copyName(): void {
        Util.copyToBoard(this.object.key);
    }

}
