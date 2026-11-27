import { ModelType } from "@/common/constants";
import { ViewManager } from "@/common/viewManager";
import { Node } from "@/model/interface/node";
import * as vscode from "vscode";
import { RabbitMQBaseNode } from "./rabbitmqBase";

export class RabbitMQQueueNode extends RabbitMQBaseNode {
    public contextValue: string = ModelType.RABBITMQ_QUEUE;
    public iconPath = new vscode.ThemeIcon("inbox");
    public queue: string;

    constructor(public meta: { name: string; messages?: number }, readonly parent: Node) {
        super(meta.name);
        this.queue = meta.name;
        this.description = `messages ${meta.messages || 0}`;
        this.init(parent);
        this.command = {
            command: "dbclient.rabbitmq.queue.view",
            title: "View RabbitMQ Messages",
            arguments: [this],
        };
    }

    public viewMessages() {
        ViewManager.createWebviewPanel({
            title: `${this.queue} messages`,
            type: `rabbitmq-message-viewer-${this.getConnectId()}-${this.queue}`,
            splitView: true,
            // The type above is already unique per topic/queue, which is what makes
            // the panel reusable. singlePage: false made ViewManager append a
            // timestamp to it, so every click opened another identical tab.
            singlePage: true,
            path: "app",
            eventHandler: (handler) => {
                handler.on("init", () => {
                    handler.emit("route", "rabbitmqMessageViewer");
                }).on("route-rabbitmqMessageViewer", () => {
                    handler.emit("config", { queue: this.queue });
                }).on<{ count?: number; requeue?: boolean }>("readRabbitMQMessages", async (options) => {
                    try {
                        const connection = await this.getRabbitMQConnection();
                        const rows = await connection.getMessages(this.queue, options.count || 20, options.requeue !== false);
                        handler.emit("messages", rows);
                    } catch (error) {
                        handler.emit("error", error instanceof Error ? error.message : String(error));
                    }
                });
            },
        });
    }

    public sendMessage() {
        ViewManager.createWebviewPanel({
            title: `${this.queue} producer`,
            type: `rabbitmq-message-producer-${this.getConnectId()}-${this.queue}`,
            splitView: true,
            // The type above is already unique per topic/queue, which is what makes
            // the panel reusable. singlePage: false made ViewManager append a
            // timestamp to it, so every click opened another identical tab.
            singlePage: true,
            path: "app",
            eventHandler: (handler) => {
                handler.on("init", () => {
                    handler.emit("route", "rabbitmqMessageProducer");
                }).on("route-rabbitmqMessageProducer", () => {
                    handler.emit("config", { queue: this.queue });
                }).on<{ payload?: string; persistent?: boolean; contentType?: string }>("sendRabbitMQMessage", async (payload) => {
                    try {
                        const connection = await this.getRabbitMQConnection();
                        const result = await connection.publishMessage({
                            queue: this.queue,
                            payload: payload.payload || "",
                            persistent: payload.persistent !== false,
                            contentType: payload.contentType || "text/plain",
                        });
                        handler.emit("sent", result);
                    } catch (error) {
                        handler.emit("error", error instanceof Error ? error.message : String(error));
                    }
                });
            },
        });
    }
}
