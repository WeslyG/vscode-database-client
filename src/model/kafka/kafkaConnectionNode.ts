import { ConfigKey, ModelType } from "@/common/constants";
import { applyConnectionNaming } from "@/model/connectionNodeName";
import { Global } from "@/common/global";
import { Util } from "@/common/util";
import { CommandKey, Node } from "@/model/interface/node";
import * as vscode from "vscode";
import { KafkaBaseNode } from "./kafkaBase";
import { KafkaConsumerGroupNode } from "./kafkaConsumerGroupNode";
import { KafkaTopicGroupNode } from "./kafkaTopicGroupNode";

export class KafkaConnectionNode extends KafkaBaseNode {
    public contextValue: string = ModelType.KAFKA_CONNECTION;
    public iconPath: string | vscode.ThemeIcon = new vscode.ThemeIcon("server-environment");

    constructor(readonly key: string, readonly parent: Node) {
        super(key);
        this.init(parent);
        applyConnectionNaming(
            this,
            this.host || this.brokers || "Kafka",
            parent.name,
            Global.getConfig(ConfigKey.PREFER_CONNECTION_NAME, true),
            vscode.TreeItemCollapsibleState.None,
        );
        this.cacheSelf();
    }

    async getChildren(): Promise<Node[]> {
        return [
            new KafkaTopicGroupNode(this),
            new KafkaConsumerGroupNode(this),
        ];
    }

    public copyName() {
        Util.copyToBoard(this.brokers || this.host);
    }

    public async deleteConnection() {
        Util.confirm(vscode.l10n.t(`Are you sure you want to Delete Connection {0} ? `, this.label), async () => {
            this.indent({ command: CommandKey.delete });
        });
    }
}
