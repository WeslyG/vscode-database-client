import { ModelType } from "@/common/constants";
import { Node } from "@/model/interface/node";
import { S3ObjectSummary } from "@/service/connect/s3Connection";
import * as vscode from "vscode";
import { S3FolderNode } from "./s3FolderNode";
import { S3ObjectNode } from "./s3ObjectNode";
import { S3PrefixNode } from "./s3PrefixNode";

export class S3BucketNode extends S3PrefixNode {
    public contextValue: string = ModelType.S3_BUCKET;
    public iconPath: string | vscode.ThemeIcon = new vscode.ThemeIcon("database");

    constructor(readonly bucketName: string, parent: Node, private creationDate?: Date) {
        super(bucketName, "", bucketName, parent);
        this.label = bucketName;
        if (creationDate) this.description = creationDate.toISOString();
    }

    protected createFolderNode(prefix: string): Node {
        return new S3FolderNode(this.bucketName, prefix, this);
    }

    protected createObjectNode(object: S3ObjectSummary): Node {
        return new S3ObjectNode(this.bucketName, object, this);
    }
}
