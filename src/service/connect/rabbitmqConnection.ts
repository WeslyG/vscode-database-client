import axios, { AxiosInstance } from "axios";
import { NoTransactionConnection, queryCallback } from "./connection";
import { RabbitMQNodeOptions } from "@/model/interface/nodeOptions";
import { Console } from "@/common/Console"

interface RabbitMQMessage {
    payload: string;
    payload_bytes: number;
    exchange: string;
    routing_key: string;
    redelivered: boolean;
    properties: Record<string, unknown>;
}

interface RabbitMQPublishOptions {
    queue?: string;
    exchange?: string;
    routingKey?: string;
    payload: string;
    persistent?: boolean;
    contentType?: string;
}

interface AmqpChannelLike {
    publish(exchange: string, routingKey: string, content: Buffer, options?: unknown): boolean;
    sendToQueue(queue: string | undefined, content: Buffer, options?: unknown): boolean;
    close(): Promise<unknown>;
}

interface AmqpConnectionLike {
    createChannel(): Promise<AmqpChannelLike>;
    close(): Promise<unknown>;
}

interface AmqpConnectOptions {
    timeout: number;
}

type AmqpConnect = (url: string, options?: AmqpConnectOptions) => Promise<AmqpConnectionLike>;

function connectRabbitMQ(url: string, options?: AmqpConnectOptions): Promise<AmqpConnectionLike> {
    const amqp = require("amqplib") as { connect: AmqpConnect };
    return amqp.connect(url, options);
}

function trimSlash(value: string): string {
    return value ? value.replace(/\/+$/, "") : value;
}

function encodeVhost(vhost: string): string {
    return encodeURIComponent(vhost || "/");
}

export function createRabbitMQAmqpUrl(node: RabbitMQNodeOptions): string {
    if (node.connectionUrl) return node.connectionUrl;
    const protocol = node.useSSL ? "amqps" : "amqp";
    const host = node.host || "127.0.0.1";
    const port = node.port || (node.useSSL ? 5671 : 5672);
    const vhost = encodeURIComponent(node.database || node.vhost || "/");
    const user = encodeURIComponent(node.user || "guest");
    const password = encodeURIComponent(node.password || "guest");
    return `${protocol}://${user}:${password}@${host}:${port}/${vhost}`;
}

export function createRabbitMQManagementUrl(node: RabbitMQNodeOptions): string {
    if (node.managementUrl) return trimSlash(node.managementUrl);
    const protocol = node.managementUseSSL ? "https" : "http";
    const host = node.host || "127.0.0.1";
    const port = node.managementPort || 15672;
    return `${protocol}://${host}:${port}/api`;
}

export class RabbitMQConnection extends NoTransactionConnection {
    private connection!: AmqpConnectionLike;
    private channel!: AmqpChannelLike;
    private managementClient: AxiosInstance;

    constructor(
        private node: RabbitMQNodeOptions,
        private amqpConnect: AmqpConnect = connectRabbitMQ,
        managementClient?: AxiosInstance
    ) {
        super("RabbitMQ");
        this.managementClient = managementClient || axios.create({
            baseURL: createRabbitMQManagementUrl(node),
            timeout: parseInt(String(node.requestTimeout || 10000)),
            auth: {
                username: node.user || "guest",
                password: node.password || "guest",
            },
        });
    }

    query(_sql: string, callback?: queryCallback): void;
    query(_sql: string, _values: unknown, callback?: queryCallback): void;
    query(_sql: string, values?: unknown, callback?: queryCallback) {
        const cb = callback || (values instanceof Function ? values as queryCallback : null);
        if (cb) cb(new Error("RabbitMQ connection does not support SQL query."));
    }

    async listQueues(): Promise<unknown[]> {
        const response = await this.managementClient.get(`/queues/${encodeVhost(this.node.database || this.node.vhost || "/")}`);
        return response.data || [];
    }

    async listExchanges(): Promise<unknown[]> {
        const response = await this.managementClient.get(`/exchanges/${encodeVhost(this.node.database || this.node.vhost || "/")}`);
        return response.data || [];
    }

    async getMessages(queue: string, count = 20, requeue = true): Promise<RabbitMQMessage[]> {
        const response = await this.managementClient.post(
            `/queues/${encodeVhost(this.node.database || this.node.vhost || "/")}/${encodeURIComponent(queue)}/get`,
            {
                count,
                ackmode: requeue ? "ack_requeue_true" : "ack_requeue_false",
                encoding: "auto",
                truncate: 50000,
            }
        );
        return response.data || [];
    }

    async publishMessage(options: RabbitMQPublishOptions): Promise<boolean> {
        const payload = Buffer.from(options.payload || "");
        const publishOptions = {
            persistent: options.persistent !== false,
            contentType: options.contentType || "text/plain",
        };
        if (options.exchange) {
            return this.channel.publish(options.exchange, options.routingKey || "", payload, publishOptions);
        }
        return this.channel.sendToQueue(options.queue, payload, publishOptions);
    }

    connect(callback: (err: Error | null) => void): void {
        this.amqpConnect(createRabbitMQAmqpUrl(this.node), {
            timeout: parseInt(String(this.node.connectTimeout || 5000)),
        }).then(async (connection) => {
            this.connection = connection;
            this.channel = await connection.createChannel();
            this.connected = true;
            callback(null);
        }).catch((error) => callback(error instanceof Error ? error : new Error(String(error))));
    }

    /** A channel is opened and closed: that is the protocol's own "are you there". */
    async probe(): Promise<boolean> {
        if (!this.connected) {
            return false;
        }
        const channel = await this.connection.createChannel();
        await channel.close();
        return true;
    }

    end(): void {
        this.connected = false;
        // closing an already-broken socket fails, and that is fine - but it is not silent
        if (this.channel) this.channel.close().catch((error: unknown) => Console.debug(`rabbitmq: closing the channel failed: ${error instanceof Error ? error.message : String(error)}`));
        if (this.connection) this.connection.close().catch((error: unknown) => Console.debug(`rabbitmq: closing the connection failed: ${error instanceof Error ? error.message : String(error)}`));
    }

}
