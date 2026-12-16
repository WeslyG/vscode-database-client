import { Node } from "./interface/node";
import { ConnectionManager } from "../service/connectionManager";
import { SqlDialect } from "@/service/dialect/sqlDialect";
import { ServiceManager } from "@/service/serviceManager";
import { DatabaseType } from "@/common/constants";
import { DatabaseCache } from "@/service/common/databaseCache";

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

const endpointFields = ["host", "endpoint", "managementUrl", "brokers", "sentinels"] as const;

function unsafeEndpoint(value: unknown): boolean {
    return typeof value === "string" && /[@?#]/.test(value);
}

export abstract class NodeUtil {
    public static hasUnsafeEndpoint(node: Node, edited?: Node): boolean {
        // An explicit correction in the form can replace a protected endpoint.
        // Omission from the public editor cannot.
        const unsafe = (value: unknown, replacement?: string) =>
            unsafeEndpoint(value) && (replacement === undefined || unsafeEndpoint(replacement));
        return unsafe(node.ssh?.host, edited?.ssh?.host) || endpointFields.some(field => unsafe(node[field], edited?.[field]));
    }

    public static publicConnection(node: Node): Record<string, unknown> {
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

    public static of(node: unknown): Node {
        if (!node) {
            // callers rely on the falsy value being passed through
            return node as Node;
        }
        const target = node as Node;
        if (target.port !== undefined && isNaN(target.port)) {
            (target as { port: number | null }).port = null;
        }
        if (!(target instanceof Node)) {
            Object.setPrototypeOf(target, Node.prototype)
        }
        if (target.dialect && !(target.dialect instanceof SqlDialect) && target.dbType != DatabaseType.S3) {
            target.dialect = ServiceManager.getDialect(target.dbType)
        }
        return target;
    }

    public static removeParent<T>(nodes: T): T {
        if (!nodes) return nodes;
        const candidate = nodes as unknown as Node;
        // if is node instance
        if ((candidate as { uid?: string }).uid || candidate instanceof Node) {
            return NodeUtil.of({ ...candidate, parent: null, provider: null, context: null, command: null }) as unknown as T
        }
        if (Array.isArray(nodes)) {
            return nodes.map(this.removeParent) as unknown as T
        }
        // if is node object map
        const result: Record<string, unknown> = {};
        for (const nodeKey of Object.keys(nodes as object)) {
            const value = (nodes as Record<string, unknown>)[nodeKey];
            if (!value) continue;
            result[nodeKey] = this.removeParent(value)
        }
        return result as T;
    }

    /** Drop the cached children of a node, so the next expansion re-reads them. */
    public static clearChildCache(node: Node) {
        DatabaseCache.setChildCache(node.uid, null)
    }

    public static getTunnelPort(connectId: string): number {
        return ConnectionManager.getTunnelPort(connectId)
    }

}
