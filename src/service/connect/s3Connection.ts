import EventEmitter = require("events");
import {
    CopyObjectCommand,
    DeleteObjectCommand,
    GetObjectCommand,
    HeadObjectCommand,
    ListBucketsCommand,
    ListObjectsV2Command,
    PutObjectCommand,
    S3Client,
    S3ClientConfig,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createReadStream, createWriteStream, promises as fsPromises } from "fs";
import { NoTransactionConnection, queryCallback } from "./connection";
import { S3NodeOptions } from "@/model/interface/nodeOptions";

/** The response body shapes the SDK hands back for GetObject. */
interface S3StreamBody {
    transformToByteArray?: () => Promise<Uint8Array>;
    on?: (event: string, listener: (chunk: Buffer | Uint8Array | string) => void) => unknown;
    pipe?: (destination: NodeJS.WritableStream) => unknown;
    [Symbol.asyncIterator]?: () => AsyncIterator<Buffer | Uint8Array | string>;
}

type S3ObjectBody = Buffer | Uint8Array | string | S3StreamBody;

interface S3BucketLike {
    Name?: string;
    CreationDate?: Date;
}

interface S3PrefixLike {
    Prefix?: string;
}

interface S3ObjectLike {
    Key?: string;
    Size?: number;
    LastModified?: Date;
    ETag?: string;
    StorageClass?: string;
}

interface S3SendResult {
    Buckets?: S3BucketLike[];
    CommonPrefixes?: S3PrefixLike[];
    Contents?: S3ObjectLike[];
    IsTruncated?: boolean;
    NextContinuationToken?: string;
    Body?: S3ObjectBody;
    ContentLength?: number;
}

interface S3ClientLike {
    send(command: object): Promise<S3SendResult>;
    destroy?(): void;
}

type S3ClientFactory = (config: S3ClientConfig) => S3ClientLike;
type S3Presigner = (client: S3ClientLike, command: object, options: { expiresIn: number }) => Promise<string>;

interface S3BucketSummary {
    name: string;
    creationDate?: Date;
}

interface S3PrefixSummary {
    prefix: string;
    name: string;
}

export interface S3ObjectSummary {
    key: string;
    name: string;
    size: number;
    lastModified?: Date;
    etag?: string;
    storageClass?: string;
}

export interface S3ListResult {
    prefixes: S3PrefixSummary[];
    objects: S3ObjectSummary[];
}

export function normalizeS3Endpoint(node: S3NodeOptions): string | undefined {
    const endpoint = String(node.endpoint || "").trim();
    if (endpoint) {
        if (/^https?:\/\//i.test(endpoint)) return endpoint.replace(/\/+$/, "");
        const scheme = node.useSSL === false ? "http" : "https";
        return `${scheme}://${endpoint.replace(/\/+$/, "")}`;
    }
    // The form asks for host and port as well as endpoint, and only endpoint was read:
    // filling in host and port (the obvious fields) silently sent every request to AWS.
    const host = String(node.host || "").trim();
    if (!host) return undefined;
    const scheme = node.useSSL === false ? "http" : "https";
    const port = node.port && !/:\d+$/.test(host) ? `:${node.port}` : "";
    return `${scheme}://${host}${port}`;
}

export function createS3ClientConfig(node: S3NodeOptions): S3ClientConfig {
    const credentials = node.accessKeyId || node.secretAccessKey || node.sessionToken
        ? {
            accessKeyId: node.accessKeyId || "",
            secretAccessKey: node.secretAccessKey || "",
            sessionToken: node.sessionToken || undefined,
        }
        : undefined;
    return {
        region: node.region || "us-east-1",
        endpoint: normalizeS3Endpoint(node),
        forcePathStyle: !!node.forcePathStyle,
        credentials,
    };
}

export function formatS3Error(error: unknown): string {
    if (!error) return "Unknown S3 error";
    if (typeof error === "string") return error;

    const candidate = error as { name?: string; Code?: string; code?: string; message?: string; Message?: string };
    const name = candidate.name || candidate.Code || candidate.code;
    const message = candidate.message || candidate.Message;
    if (name && message) return `${name}: ${message}`;
    return message || name || String(error);
}

export function buildS3CopySource(bucket: string, key: string): string {
    const encodedBucket = encodeURIComponent(bucket);
    const encodedKey = String(key || "")
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/");
    return `/${encodedBucket}/${encodedKey}`;
}

async function streamToBuffer(body: S3ObjectBody | null | undefined): Promise<Buffer> {
    if (!body) return Buffer.alloc(0);
    if (Buffer.isBuffer(body)) return body;
    if (body instanceof Uint8Array) return Buffer.from(body);
    if (typeof body === "string") return Buffer.from(body);
    if (typeof body.transformToByteArray === "function") {
        return Buffer.from(await body.transformToByteArray());
    }

    const chunks: Buffer[] = [];
    if (typeof body.on === "function") {
        const emitter = body.on.bind(body);
        return await new Promise<Buffer>((resolve, reject) => {
            emitter("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
            emitter("error", reject);
            emitter("end", () => resolve(Buffer.concat(chunks)));
        });
    }

    const asyncIteratorFactory = body[Symbol.asyncIterator];
    if (typeof asyncIteratorFactory === "function") {
        const iterator = asyncIteratorFactory.call(body);
        let next = await iterator.next();
        while (!next.done) {
            const chunk = next.value;
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            next = await iterator.next();
        }
        return Buffer.concat(chunks);
    }

    return Buffer.from(String(body));
}

async function streamToFile(
    body: S3ObjectBody | null | undefined,
    targetPath: string,
    onProgress?: (done: number, total: number) => void,
    total = 0,
): Promise<void> {
    const stream = body as S3StreamBody | null | undefined;
    if (stream && typeof stream.pipe === "function") {
        await new Promise<void>((resolve, reject) => {
            const output = createWriteStream(targetPath);
            let done = 0;
            stream.on?.("error", reject);
            output.on("error", reject);
            output.on("finish", resolve);
            // the download itself has no progress event; counting the bytes as they pass is
            // what lets a 2 GB object show how far along it is
            stream.on?.("data", (chunk: unknown) => {
                done += typeof chunk === "string" ? Buffer.byteLength(chunk) : (chunk as { length?: number })?.length || 0;
                onProgress?.(done, total);
            });
            stream.pipe?.(output);
        });
        return;
    }
    const buffer = await streamToBuffer(body);
    onProgress?.(buffer.length, buffer.length || total);
    await fsPromises.writeFile(targetPath, buffer);
}

function displayNameFromPrefix(key: string, prefix: string): string {
    const withoutPrefix = key.startsWith(prefix) ? key.slice(prefix.length) : key;
    const trimmed = withoutPrefix.replace(/\/$/, "");
    if (!trimmed) return key.replace(/\/$/, "");
    const segments = trimmed.split("/");
    return segments[segments.length - 1] || trimmed;
}

export class S3Connection extends NoTransactionConnection {
    private client: S3ClientLike;

    constructor(
        private node: S3NodeOptions,
        private clientFactory: S3ClientFactory = (config) => new S3Client(config),
        private presigner: S3Presigner = getSignedUrl as unknown as S3Presigner
    ) {
        super("S3");
        this.client = this.clientFactory(createS3ClientConfig(node));
    }

    public getClient(): S3ClientLike {
        return this.client;
    }

    query(_sql: string, callback?: queryCallback): void | EventEmitter;
    query(_sql: string, _values: unknown, callback?: queryCallback): void | EventEmitter;
    query(_sql: string, values?: unknown, callback?: queryCallback) {
        const cb = callback || (values instanceof Function ? values as queryCallback : null);
        if (cb) cb(new Error("S3 connection does not support SQL query."));
    }

    connect(callback: (err: Error | null) => void): void {
        this.client.send(new ListBucketsCommand({}))
            .then(() => {
                this.connected = true;
                callback(null);
            })
            .catch((error) => callback(new Error(`S3 connect failed: ${formatS3Error(error)}`)));
    }

    end(): void {
        this.connected = false;
        if (this.client.destroy) this.client.destroy();
    }


    public async listBuckets(): Promise<S3BucketSummary[]> {
        const result = await this.client.send(new ListBucketsCommand({}));
        return (result.Buckets || [])
            .filter((bucket) => bucket && bucket.Name)
            .map((bucket) => ({
                name: bucket.Name as string,
                creationDate: bucket.CreationDate,
            }));
    }

    public async listObjects(bucket: string, prefix: string = ""): Promise<S3ListResult> {
        const prefixes: S3PrefixSummary[] = [];
        const objects: S3ObjectSummary[] = [];
        let continuationToken: string | undefined;

        do {
            const result = await this.client.send(new ListObjectsV2Command({
                Bucket: bucket,
                Prefix: prefix,
                Delimiter: "/",
                ContinuationToken: continuationToken,
            }));

            for (const item of result.CommonPrefixes || []) {
                if (!item.Prefix) continue;
                prefixes.push({
                    prefix: item.Prefix,
                    name: displayNameFromPrefix(item.Prefix, prefix),
                });
            }

            for (const item of result.Contents || []) {
                const key = item.Key || "";
                if (!key || key === prefix) continue;
                objects.push({
                    key,
                    name: displayNameFromPrefix(key, prefix),
                    size: item.Size || 0,
                    lastModified: item.LastModified,
                    etag: item.ETag,
                    storageClass: item.StorageClass,
                });
            }

            continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
        } while (continuationToken);

        return { prefixes, objects };
    }

    public async uploadObject(bucket: string, key: string, filePath: string): Promise<void> {
        await this.client.send(new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: createReadStream(filePath),
        }));
    }

    public async downloadObject(
        bucket: string,
        key: string,
        targetPath: string,
        onProgress?: (done: number, total: number) => void,
    ): Promise<void> {
        const result = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        const total = Number(result.ContentLength ?? 0);
        await streamToFile(result.Body, targetPath, onProgress, total);
    }

    public async getObjectBuffer(bucket: string, key: string, maxBytes: number): Promise<Buffer> {
        const head = await this.client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        if (head.ContentLength != null && head.ContentLength > maxBytes) {
            throw new Error(`S3 object is larger than ${maxBytes} bytes.`);
        }

        const result = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        const buffer = await streamToBuffer(result.Body);
        if (buffer.length > maxBytes) {
            throw new Error(`S3 object is larger than ${maxBytes} bytes.`);
        }
        return buffer;
    }

    public async deleteObject(bucket: string, key: string): Promise<void> {
        await this.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    }

    public async copyObject(bucket: string, sourceKey: string, targetKey: string, targetBucket: string = bucket): Promise<void> {
        await this.client.send(new CopyObjectCommand({
            Bucket: targetBucket,
            Key: targetKey,
            CopySource: buildS3CopySource(bucket, sourceKey),
        }));
    }

    public async createFolder(bucket: string, prefix: string): Promise<void> {
        const folderKey = prefix.endsWith("/") ? prefix : `${prefix}/`;
        await this.client.send(new PutObjectCommand({
            Bucket: bucket,
            Key: folderKey,
            Body: "",
        }));
    }

    public async createPresignedGetUrl(bucket: string, key: string, expiresIn: number): Promise<string> {
        return await this.presigner(
            this.client,
            new GetObjectCommand({ Bucket: bucket, Key: key }),
            { expiresIn }
        );
    }
}
