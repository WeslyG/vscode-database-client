import { Node } from "@/model/interface/node";
import * as fs from "fs";
import {
    Admin,
    GroupDescriptions,
    GroupOverview,
    IHeaders,
    ITopicMetadata,
    Kafka,
    KafkaConfig,
    Message,
    FetchOffsetsPartition,
    RecordMetadata,
    SASLOptions,
    SeekEntry,
    logLevel,
} from "kafkajs";
import { IConnection, queryCallback } from "./connection";

export type KafkaReadStartMode = "beginning" | "latest" | "offset";

interface KafkaReadOptions {
    topic: string;
    partition?: number;
    startMode: KafkaReadStartMode;
    offset?: string | number;
    limit?: number;
    timeoutMs?: number;
}

interface KafkaMessageRow {
    topic: string;
    partition: number;
    offset: string;
    timestamp: string;
    key: string;
    value: string;
    headers: { [key: string]: string };
}

interface KafkaSendOptions {
    topic: string;
    partition?: number;
    key?: string;
    value: string;
    headers?: { [key: string]: string };
}

type KafkaFactory = (config: KafkaConfig) => Kafka;

function bufferToText(value: unknown): string {
    if (value == null) return "";
    if (Buffer.isBuffer(value)) return value.toString("utf8");
    return String(value);
}

function normalizeHeaders(headers: IHeaders | undefined): { [key: string]: string } {
    const source = headers || {};
    const result: { [key: string]: string } = {};
    for (const key of Object.keys(source)) {
        result[key] = bufferToText(source[key]);
    }
    return result;
}

export function normalizeKafkaBrokers(node: { brokers?: string; host?: string; port?: number | string }): string[] {
    const source = node.brokers || node.host || "127.0.0.1:9092";
    return String(source)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => {
            if (item.includes(":")) return item;
            return `${item}:${node.port || 9092}`;
        });
}

export function createKafkaConfig(node: Node): KafkaConfig {
    const config: KafkaConfig = {
        clientId: node.clientId || "dbclient",
        brokers: normalizeKafkaBrokers(node),
        logLevel: logLevel.ERROR,
        connectionTimeout: parseInt(String(node.connectTimeout || 5000)),
        requestTimeout: parseInt(String(node.requestTimeout || 30000)),
    };

    if (node.useSSL) {
        if (node.caPath || node.clientCertPath || node.clientKeyPath) {
            config.ssl = {
                rejectUnauthorized: false,
                ca: node.caPath ? [fs.readFileSync(node.caPath, "utf8")] : undefined,
                cert: node.clientCertPath ? fs.readFileSync(node.clientCertPath, "utf8") : undefined,
                key: node.clientKeyPath ? fs.readFileSync(node.clientKeyPath, "utf8") : undefined,
            };
        } else {
            config.ssl = true;
        }
    }

    if (node.kafkaAuth && node.kafkaAuth !== "none") {
        // kafkajs types each mechanism as a separate literal union, while the node
        // keeps the configured value as one union of the three supported names.
        config.sasl = {
            mechanism: node.kafkaAuth,
            username: node.user || "",
            password: node.password || "",
        } as SASLOptions;
    }

    return config;
}

export class KafkaConnection extends IConnection {
    private connected = false;
    private kafka: Kafka;

    constructor(private node: Node, private kafkaFactory: KafkaFactory = (config) => new Kafka(config)) {
        super();
        this.kafka = kafkaFactory(createKafkaConfig(node));
    }

    query(_sql: string, callback?: queryCallback): void;
    query(_sql: string, _values: unknown, callback?: queryCallback): void;
    query(_sql: string, values?: unknown, callback?: queryCallback) {
        const cb = callback || (values instanceof Function ? values as queryCallback : null);
        if (cb) cb(new Error("Kafka connection does not support SQL query."));
    }

    async getAdmin(): Promise<Admin> {
        const admin = this.kafka.admin();
        await admin.connect();
        return admin;
    }

    async withAdmin<T>(runner: (admin: Admin) => Promise<T>): Promise<T> {
        const admin = await this.getAdmin();
        try {
            return await runner(admin);
        } finally {
            await admin.disconnect();
        }
    }

    async listTopics(): Promise<string[]> {
        return this.withAdmin((admin) => admin.listTopics());
    }

    async describeTopics(topics?: string[]): Promise<{ topics: ITopicMetadata[] }> {
        return this.withAdmin((admin) => admin.fetchTopicMetadata(topics ? { topics } : undefined));
    }

    async fetchTopicOffsets(topic: string): Promise<Array<SeekEntry & { high: string; low: string }>> {
        return this.withAdmin((admin) => admin.fetchTopicOffsets(topic));
    }

    async listConsumerGroups(): Promise<GroupOverview[]> {
        return this.withAdmin(async (admin) => {
            const result = await admin.listGroups();
            return result.groups || [];
        });
    }

    async describeConsumerGroups(groupIds: string[]): Promise<GroupDescriptions> {
        return this.withAdmin((admin) => admin.describeGroups(groupIds));
    }

    async fetchConsumerGroupOffsets(groupId: string, topics?: string[]): Promise<Array<{ topic: string; partitions: FetchOffsetsPartition[] }>> {
        return this.withAdmin((admin) => admin.fetchOffsets({ groupId, topics }));
    }

    async readMessages(options: KafkaReadOptions): Promise<KafkaMessageRow[]> {
        const limit = Math.max(1, parseInt(String(options.limit || 100)));
        const timeoutMs = Math.max(500, parseInt(String(options.timeoutMs || 8000)));
        const groupId = `dbclient-preview-${Date.now()}-${Math.round(Math.random() * 100000)}`;
        const consumer = this.kafka.consumer({ groupId });
        const messages: KafkaMessageRow[] = [];
        let completed = false;
        let timer: NodeJS.Timeout;

        const finish = async (resolve: (rows: KafkaMessageRow[]) => void) => {
            if (completed) return;
            completed = true;
            clearTimeout(timer);
            try {
                await consumer.disconnect();
            } finally {
                resolve(messages);
            }
        };

        return new Promise<KafkaMessageRow[]>((resolve, reject) => {
            void (async () => {
                try {
                    await consumer.connect();
                    await consumer.subscribe({
                        topic: options.topic,
                        fromBeginning: options.startMode === "beginning" || options.startMode === "offset",
                    });
                    if (options.startMode === "offset" && options.offset != null) {
                        consumer.seek({
                            topic: options.topic,
                            partition: options.partition || 0,
                            offset: String(options.offset),
                        });
                    }
                    timer = setTimeout(() => finish(resolve), timeoutMs);
                    await consumer.run({
                        eachMessage: async ({ topic, partition, message }) => {
                            if (options.partition != null && partition !== options.partition) return;
                            messages.push({
                                topic,
                                partition,
                                offset: message.offset,
                                timestamp: message.timestamp,
                                key: bufferToText(message.key),
                                value: bufferToText(message.value),
                                headers: normalizeHeaders(message.headers),
                            });
                            if (messages.length >= limit) await finish(resolve);
                        },
                    });
                } catch (error) {
                    clearTimeout(timer);
                    try {
                        await consumer.disconnect();
                    } catch (_disconnectError) {
                        // disconnecting a consumer that already left the group is not an error
                    }
                    reject(error);
                }
            })().catch(reject);
        });
    }

    async sendMessage(options: KafkaSendOptions): Promise<RecordMetadata[]> {
        const producer = this.kafka.producer();
        await producer.connect();
        try {
            const message: Message = {
                key: options.key,
                value: options.value,
                headers: options.headers || {},
            };
            if (options.partition != null) message.partition = options.partition;
            return await producer.send({
                topic: options.topic,
                messages: [message],
            });
        } finally {
            await producer.disconnect();
        }
    }

    connect(callback: (err: Error | null) => void): void {
        this.withAdmin(async (admin) => {
            await admin.listTopics();
            this.connected = true;
        }).then(() => callback(null)).catch((error) => callback(error instanceof Error ? error : new Error(String(error))));
    }

    beginTransaction(callback: (err: Error | null) => void): void {
        callback(new Error("Kafka connection does not support transactions."));
    }

    rollback(): void {
    }

    commit(): void {
    }

    end(): void {
        this.connected = false;
    }

    isAlive(): boolean {
        return this.connected;
    }
}
