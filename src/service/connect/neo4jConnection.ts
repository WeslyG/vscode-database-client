import EventEmitter = require("events");
import { FieldInfo } from "@/common/typeDef";
import { NonAtomicTransactionConnection, Row, queryCallback } from "./connection";
import { answerError } from "./connectSupport";
import { SqlNodeOptions } from "@/model/interface/nodeOptions";
import { Console } from "@/common/Console"

interface Neo4jConfig {
    uri: string;
    user: string;
    password: string;
    database: string;
    connectTimeout: number;
    requestTimeout: number;
    encrypted: boolean;
}

/** The integer-like driver value (neo4j.Integer) as used here. */
interface Neo4jIntegerLike {
    toNumber(): number;
    inSafeRange?(): boolean;
    toString(): string;
}

interface Neo4jNodeLike {
    identity?: unknown;
    labels?: unknown[];
    properties?: Record<string, unknown>;
    elementId?: string;
}

interface Neo4jRelationshipLike {
    identity?: unknown;
    type?: string;
    start?: unknown;
    end?: unknown;
    properties?: Record<string, unknown>;
    elementId?: string;
    startNodeElementId?: string;
    endNodeElementId?: string;
}

interface Neo4jPathLike {
    start?: unknown;
    end?: unknown;
    segments?: unknown[];
}

interface Neo4jRecordLike {
    toObject?(): unknown;
    keys?: string[];
    get?(key: string): unknown;
}

interface Neo4jSessionLike {
    run(cypher: string, params: Record<string, unknown>): Promise<{ records?: Neo4jRecordLike[] }>;
    close(): Promise<unknown>;
}

interface Neo4jDriverLike {
    verifyConnectivity(): Promise<unknown>;
    session(options: { database: string }): Neo4jSessionLike;
    close(): Promise<unknown>;
}

interface Neo4jAuthProvider {
    basic(user: string, password: string): unknown;
}

interface Neo4jDriverOptions {
    connectionAcquisitionTimeout: number;
    maxTransactionRetryTime: number;
}

type Neo4jDriverFactory = (uri: string, auth: unknown, options: Neo4jDriverOptions) => Neo4jDriverLike;

const DATABASE_CYPHER = "SHOW DATABASES YIELD name RETURN name ORDER BY name";
const LABEL_CYPHER = "CALL db.labels() YIELD label RETURN label ORDER BY label";
const RELATIONSHIP_CYPHER = "CALL db.relationshipTypes() YIELD relationshipType RETURN relationshipType ORDER BY relationshipType";

function parseNumber(value: unknown, defaultValue: number): number {
    const parsed = parseInt(String(value == null || value === "" ? defaultValue : value));
    return Number.isFinite(parsed) ? parsed : defaultValue;
}

function defaultDriverFactory(uri: string, auth: unknown, options: Neo4jDriverOptions): Neo4jDriverLike {
    const neo4j = require("neo4j-driver");
    return neo4j.driver(uri, auth, options);
}

function defaultAuthProvider(): Neo4jAuthProvider {
    return require("neo4j-driver").auth;
}

export function createNeo4jConfig(node: SqlNodeOptions): Neo4jConfig {
    const host = node.host || "127.0.0.1";
    const port = parseNumber(node.port, 7687);
    const encrypted = !!node.useSSL;
    const uri = String(node.connectionUrl || "").trim() || `${encrypted ? "bolt+s" : "bolt"}://${host}:${port}`;
    return {
        uri,
        user: node.user || "neo4j",
        password: node.password || "",
        database: node.database || "neo4j",
        connectTimeout: parseNumber(node.connectTimeout, 5000),
        requestTimeout: parseNumber(node.requestTimeout, 10000),
        encrypted,
    };
}

function isNeo4jInteger(value: unknown): value is Neo4jIntegerLike {
    if (!value || typeof value !== "object") return false;
    const candidate = value as { toNumber?: unknown; inSafeRange?: unknown };
    return typeof candidate.toNumber === "function"
        && (typeof candidate.inSafeRange === "function" || Object.prototype.hasOwnProperty.call(value, "low"));
}

function serializeInteger(value: Neo4jIntegerLike): number | string {
    if (typeof value.inSafeRange === "function" && !value.inSafeRange()) {
        return value.toString();
    }
    const numberValue = value.toNumber();
    if (Number.isSafeInteger(numberValue)) {
        return numberValue;
    }
    return value.toString();
}

function isNeo4jNode(value: unknown): value is Neo4jNodeLike {
    if (!value || typeof value !== "object") return false;
    const candidate = value as { labels?: unknown; properties?: unknown };
    return Array.isArray(candidate.labels)
        && !!candidate.properties
        && Object.prototype.hasOwnProperty.call(value, "identity");
}

function isNeo4jRelationship(value: unknown): value is Neo4jRelationshipLike {
    if (!value || typeof value !== "object") return false;
    const candidate = value as { type?: unknown; properties?: unknown };
    return typeof candidate.type === "string"
        && !!candidate.properties
        && Object.prototype.hasOwnProperty.call(value, "identity")
        && Object.prototype.hasOwnProperty.call(value, "start")
        && Object.prototype.hasOwnProperty.call(value, "end");
}

function isNeo4jPath(value: unknown): value is Neo4jPathLike {
    if (!value || typeof value !== "object") return false;
    const candidate = value as { segments?: unknown };
    return Array.isArray(candidate.segments)
        && Object.prototype.hasOwnProperty.call(value, "start")
        && Object.prototype.hasOwnProperty.call(value, "end");
}

function isDriverObjectWithString(value: unknown): boolean {
    if (!value || typeof value !== "object" || typeof (value as { toString?: unknown }).toString !== "function") return false;
    if (Array.isArray(value) || value instanceof Date || value instanceof Map) return false;
    const candidate = value as { constructor?: unknown; toString?: unknown };
    return !!candidate.constructor && candidate.constructor !== Object && candidate.toString !== Object.prototype.toString;
}

export function serializeNeo4jValue(value: unknown): unknown {
    if (value == null) return value;
    if (isNeo4jInteger(value)) return serializeInteger(value);
    if (Array.isArray(value)) return value.map((item) => serializeNeo4jValue(item));
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Map) {
        const result: Record<string, unknown> = {};
        value.forEach((item, key) => {
            result[String(key)] = serializeNeo4jValue(item);
        });
        return result;
    }
    if (isNeo4jPath(value)) {
        return {
            start: serializeNeo4jValue(value.start),
            end: serializeNeo4jValue(value.end),
            segments: serializeNeo4jValue(value.segments),
        };
    }
    if (isNeo4jRelationship(value)) {
        return {
            identity: serializeNeo4jValue(value.identity),
            type: value.type,
            start: serializeNeo4jValue(value.start),
            end: serializeNeo4jValue(value.end),
            properties: serializeNeo4jValue(value.properties || {}),
            elementId: value.elementId,
            startNodeElementId: value.startNodeElementId,
            endNodeElementId: value.endNodeElementId,
        };
    }
    if (isNeo4jNode(value)) {
        return {
            identity: serializeNeo4jValue(value.identity),
            labels: serializeNeo4jValue(value.labels || []),
            properties: serializeNeo4jValue(value.properties || {}),
            elementId: value.elementId,
        };
    }
    if (isDriverObjectWithString(value)) return (value as { toString(): string }).toString();
    if (typeof value === "object") {
        const result: Record<string, unknown> = {};
        const source = value as Record<string, unknown>;
        for (const key of Object.keys(source)) {
            result[key] = serializeNeo4jValue(source[key]);
        }
        return result;
    }
    return value;
}

function recordToRow(record: Neo4jRecordLike): Row {
    if (record && typeof record.toObject === "function") {
        return serializeNeo4jValue(record.toObject()) as Row;
    }
    const row: Row = {};
    for (const key of record?.keys || []) {
        row[key] = serializeNeo4jValue(record.get ? record.get(key) : undefined);
    }
    return row;
}

function createFields(rows: Row[]): FieldInfo[] {
    const names: string[] = [];
    for (const row of rows) {
        for (const key of Object.keys(row || {})) {
            if (!names.includes(key)) names.push(key);
        }
    }
    return names.map((name) => ({
        name,
        orgName: name,
        table: "",
        orgTable: "",
        db: "",
        schema: "",
        catalog: "",
        charsetNr: 0,
        length: 0,
        flags: 0,
        decimals: 0,
        zeroFill: false,
        protocol41: true,
        nullable: "YES",
        type: "text",
    } as unknown as FieldInfo));
}

function firstValue(row: Row): unknown {
    const key = Object.keys(row || {})[0];
    return key == null ? null : row[key];
}

export class Neo4jConnection extends NonAtomicTransactionConnection {
    private config: Neo4jConfig;
    private driver: Neo4jDriverLike;

    constructor(
        private node: SqlNodeOptions,
        private driverFactory: Neo4jDriverFactory = defaultDriverFactory,
        private authProvider: Neo4jAuthProvider = defaultAuthProvider()
    ) {
        super();
        this.config = createNeo4jConfig(node);
        this.driver = this.driverFactory(this.config.uri, this.authProvider.basic(this.config.user, this.config.password || ""), {
            connectionAcquisitionTimeout: this.config.connectTimeout,
            maxTransactionRetryTime: this.config.requestTimeout,
        });
    }

    query(sql: string, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback): void | EventEmitter {
        const cb = callback || (values instanceof Function ? values as queryCallback : null);
        const params = cb === values ? undefined : values as Record<string, unknown> | undefined;

        if (cb) {
            this.executeRows(String(sql), params)
                .then((rows) => cb(null, rows, createFields(rows), rows.length))
                .catch((error) => cb(error instanceof Error ? error : new Error(String(error))));
            return;
        }

        const emitter = new EventEmitter();
        this.executeRows(String(sql), params)
            .then((rows) => {
                rows.forEach((row, index) => emitter.emit("result", row, index === rows.length - 1));
                emitter.emit("end");
            })
            .catch((error) => answerError(emitter, undefined, error));
        return emitter;
    }

    connect(callback: (err: Error | null) => void): void {
        this.driver.verifyConnectivity()
            .then(() => {
                this.connected = true;
                callback(null);
            })
            .catch((error) => callback(error instanceof Error ? error : new Error(String(error))));
    }

    /** The driver's own check: it opens a session and asks the server to talk. */
    async probe(): Promise<boolean> {
        if (!this.connected || !this.driver) {
            return false;
        }
        await this.driver.verifyConnectivity();
        return true;
    }

    end(): void {
        this.connected = false;
        if (this.driver && typeof this.driver.close === "function") {
            // a driver that is already gone refuses to close; the reason still belongs in the log
            this.driver.close().catch((error: unknown) => Console.debug(`neo4j: closing the driver failed: ${error instanceof Error ? error.message : String(error)}`));
        }
    }


    async listDatabases(): Promise<string[]> {
        try {
            return await this.listFirstColumn(DATABASE_CYPHER);
        } catch (_error) {
            return [this.config.database];
        }
    }

    async listLabels(database?: string): Promise<string[]> {
        return await this.listFirstColumn(LABEL_CYPHER, database);
    }

    async listRelationshipTypes(database?: string): Promise<string[]> {
        return await this.listFirstColumn(RELATIONSHIP_CYPHER, database);
    }

    private async listFirstColumn(cypher: string, database?: string): Promise<string[]> {
        const rows = await this.executeRows(cypher, undefined, database);
        return rows
            .map((row) => firstValue(row))
            .filter((value) => value != null && value !== "")
            .map((value) => String(value))
            .sort((a, b) => a.localeCompare(b));
    }

    private async executeRows(cypher: string, params?: Record<string, unknown>, database?: string): Promise<Row[]> {
        const session = this.driver.session({ database: database || this.config.database });
        try {
            const result = await session.run(cypher, params || {});
            return (result.records || []).map((record) => recordToRow(record));
        } finally {
            if (session && typeof session.close === "function") {
                await session.close();
            }
        }
    }
}
