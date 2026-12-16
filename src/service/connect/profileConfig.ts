import { DatabaseType } from "@/common/constants";
import type { Node } from "@/model/interface/node";
import { isDeepStrictEqual } from "util";
import { l10n } from "vscode";

// The form carries defaults for many drivers. Store only this driver's fields
// and the shared target, transport and tree settings. Runtime node properties
// (including secondary references to credentials) never enter this list.
const sharedFields: (keyof Node)[] = [
    "name", "dbType", "host", "port", "user", "database", "schema", "disable",
    "connectTimeout", "requestTimeout", "includeDatabases", "lastUsedAt",
    "usingSSH", "useSSL", "sslVerify", "caPath", "clientCertPath", "clientKeyPath",
];

const driverFields: Record<DatabaseType, (keyof Node)[]> = {
    [DatabaseType.MYSQL]: ["timezone"],
    [DatabaseType.PG]: [],
    [DatabaseType.MSSQL]: ["encrypt", "authType", "instanceName", "domain"],
    [DatabaseType.ORACLE]: [],
    [DatabaseType.SQLITE]: ["dbPath"],
    [DatabaseType.DUCKDB]: ["dbPath"],
    [DatabaseType.CLICKHOUSE]: ["scheme"],
    [DatabaseType.TDENGINE]: ["scheme"],
    [DatabaseType.CASSANDRA]: ["localDataCenter"],
    [DatabaseType.MONGO_DB]: ["replicaSet", "srv", "useConnectionString"],
    [DatabaseType.ES]: ["esAuth", "scheme"],
    [DatabaseType.REDIS]: ["redisMode", "sentinels", "sentinelMaster"],
    [DatabaseType.KAFKA]: ["brokers", "clientId", "kafkaAuth"],
    [DatabaseType.RABBITMQ]: ["managementPort", "managementUrl", "managementUseSSL", "vhost"],
    [DatabaseType.S3]: ["region", "endpoint", "accessKeyId", "bucket", "forcePathStyle"],
    [DatabaseType.NEO4J]: [],
    [DatabaseType.ZOOKEEPER]: ["zookeeperAuthScheme"],
    [DatabaseType.ETCD]: [],
    [DatabaseType.FTP]: ["showHidden", "encoding"],
    [DatabaseType.SSH]: ["showHidden"],
    [DatabaseType.SMB]: ["showHidden", "domain"],
};

function selectFields<T>(source: T, keys: (keyof T)[]): Record<string, unknown> {
    const record: Record<string, unknown> = {};
    for (const key of keys) {
        const value = source[key];
        if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
            record[String(key)] = value;
        }
    }
    return record;
}

function strings(list: unknown): string[] {
    return Array.isArray(list) ? list.filter(item => typeof item === "string") : [];
}

export const endpointFields = ["host", "endpoint", "managementUrl", "brokers", "sentinels"] as const;

export function unsafeEndpoint(value: unknown): boolean {
    return typeof value === "string" && /[@?#]/.test(value);
}

export function publicConnection(node: Node): Record<string, unknown> {
    const fields = driverFields[node.dbType ?? DatabaseType.MYSQL];
    const record = selectFields(node, Array.isArray(fields) ? [...sharedFields, ...fields] : sharedFields);
    for (const key of endpointFields) {
        if (unsafeEndpoint(record[key])) delete record[key];
    }
    if (node.ssh) {
        const ssh = selectFields(node.ssh, ["host", "port", "username", "type", "privateKeyPath", "watingTime"]);
        if (unsafeEndpoint(ssh.host)) delete ssh.host;
        if (node.ssh.algorithms) ssh.algorithms = { cipher: strings(node.ssh.algorithms.cipher) };
        record.ssh = ssh;
    }
    if (node.tags) record.tags = strings(node.tags);
    if (node.pinedTables) record.pinedTables = strings(node.pinedTables);
    if (node.pinedTablesMap) record.pinedTablesMap = Object.fromEntries(
        Object.entries(node.pinedTablesMap).map(([name, tables]) => [name, strings(tables)])
    );
    return record;
}

type RecordData = Record<string, unknown>;

export function invalidConfig(): Error {
    return new Error(l10n.t("Invalid connection settings. Keep all profile IDs and public fields. Edit credentials in Edit Connection."));
}

function object(value: unknown): value is RecordData {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

// JSON.parse silently keeps only the last occurrence. Scan the already
// validated JSON for duplicate member names, including escaped spellings.
function checkNames(text: string): void {
    const objects: Set<string>[] = [];
    for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
        if (token === "{") objects.push(new Set());
        else if (token === "}") objects.pop();
        else if (token.endsWith(":")) {
            const name = JSON.parse(token.slice(0, -1));
            const names = objects[objects.length - 1];
            if (names.has(name)) throw invalidConfig();
            names.add(name);
        }
    }
}

const flags = new Set(["disable", "usingSSH", "useSSL", "sslVerify", "encrypt", "srv", "useConnectionString",
    "managementUseSSL", "forcePathStyle", "showHidden"]);
const choices = new Map<string, string[]>([
    ["dbType", Object.values(DatabaseType)],
    ["authType", ["default", "ntlm"]],
    ["scheme", ["http", "https"]],
    ["esAuth", ["none", "account", "token"]],
    ["redisMode", ["single", "cluster", "sentinel"]],
    ["kafkaAuth", ["none", "plain", "scram-sha-256", "scram-sha-512"]],
    ["type", ["password", "privateKey", "native"]],
]);

function validField(name: string, value: unknown): boolean {
    if (flags.has(name)) return typeof value === "boolean";
    if (value === null) return ["user", "database", "schema", "includeDatabases", "port"].includes(name);
    if (name === "port" || name === "managementPort") {
        return (Number.isInteger(value) || typeof value === "string" && /^\d+$/.test(value))
            && Number(value) > 0 && Number(value) <= 65535;
    }
    if (["lastUsedAt", "connectTimeout", "requestTimeout", "watingTime"].includes(name)) {
        return (Number.isSafeInteger(value) || typeof value === "string" && /^\d+$/.test(value))
            && Number.isSafeInteger(Number(value)) && Number(value) >= 0;
    }
    if (name === "ssh") return object(value) && Object.entries(value).every(([key, field]) => field !== null && validField(key, field));
    if (name === "pinedTablesMap" || name === "algorithms") return object(value);
    if (name === "tags" || name === "pinedTables") return Array.isArray(value);
    if (typeof value !== "string") return false;
    if (name === "name" || name === "dbPath") return value.trim().length > 0;
    return choices.get(name)?.includes(value) ?? true;
}

export function parseProfileConfig(text: string): Record<string, Record<string, unknown>> {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
        checkNames(text);
    } catch {
        // Parse errors can contain parts of a pasted password.
        throw invalidConfig();
    }
    if (!object(parsed) || !Object.keys(parsed).length) throw invalidConfig();
    for (const [id, record] of Object.entries(parsed)) {
        if (!id.trim() || id in Object.prototype || !object(record) || !record.dbType
            || !Object.entries(record).every(([name, value]) => validField(name, value))
            || (record.usingSSH && (!object(record.ssh) || !record.ssh.host))
            // The public projection is also the per-driver allowlist. Reject
            // every dropped key, even empty secrets, and lossy array coercions.
            || !isDeepStrictEqual(record, publicConnection(record as unknown as Node))) throw invalidConfig();
    }
    return parsed as Record<string, RecordData>;
}

// This editor updates existing records only. Removing the optional tunnel
// block while disabling it is safe because preserve never touches the vault.
export function requireCompleteConfig(previous: Record<string, RecordData>, next: Record<string, RecordData>): void {
    if (Object.keys(previous).length !== Object.keys(next).length) throw invalidConfig();
    for (const [id, record] of Object.entries(previous)) {
        const edited = next[id];
        if (object(record.ssh) && object(edited?.ssh)) {
            const ssh = edited.ssh;
            if (Object.keys(record.ssh).some(name => !(name in ssh))) throw invalidConfig();
        }
        if (!edited || edited.dbType !== record.dbType || Object.keys(record).some(name =>
            !(name in edited) && !(name === "ssh" && !edited.usingSSH && edited.dbType !== DatabaseType.SSH))) {
            throw invalidConfig();
        }
    }
}
