import { createHash, createHmac, randomBytes } from "crypto";
import { DatabaseType } from "../common/constants";
import { ProfileLifecycle } from "./profileLifecycle";
import type { Node } from "../model/interface/node";

const pathKey = randomBytes(32);
const urlBoundary = /,\s*(?=[a-z][a-z\d+.-]*:\/\/)/i;

function address(value?: string, persistent = false) {
    if (!value) return value;
    const endpoint = value.trim().split(/[?#]/, 1)[0];
    const scheme = endpoint.match(/^(?:[a-z][a-z\d+.-]*:)?\/\//i)?.[0] ?? "";
    const rest = endpoint.slice(scheme.length);
    const slash = rest.indexOf("/");
    const authority = slash < 0 ? rest : rest.slice(0, slash);
    const server = scheme + authority.slice(authority.lastIndexOf("@") + 1);
    const path = rest.slice(authority.length);

    // An embedded URL can contain secrets, yet the full path identifies
    // the AMQP virtual host. Keep its fingerprint distinct from literal paths.
    if (path.includes("//")) {
        // A stored target must survive a host restart. Strip embedded URL
        // credentials before hashing the persistent tuple, never serialize it.
        if (persistent) return { server, path: path.replace(/\/\/[^/]*@/g, "//") };
        return { server, pathHmac: createHmac("sha256", pathKey).update(path).digest("hex") };
    }
    return server + path;
}

function addressList(value: string | undefined, persistent: boolean, separator = /,/) {
    // Separate full URLs first, then strip credentials and query values before
    // splitting plain host lists. A bare suffix of a query is not a host.
    return value?.split(urlBoundary).flatMap<ReturnType<typeof address>>(part => {
        const target = address(part, persistent);
        return typeof target === "string" ? target.split(separator).map(host => host.trim()) : target;
    });
}

function host(node: Node, persistent: boolean) {
    switch (node.dbType) {
        case DatabaseType.ETCD:
        case DatabaseType.KAFKA:
        case DatabaseType.ZOOKEEPER:
            return addressList(node.host, persistent);
        case DatabaseType.MONGO_DB:
        case DatabaseType.CASSANDRA:
        case DatabaseType.REDIS:
            return addressList(node.host, persistent, /[,;\s]+/);
        default:
            return address(node.host, persistent);
    }
}

function endpoint(node: Node, persistent = false) {
    const ssh = node.usingSSH && node.ssh;
    return [
        host(node, persistent), node.port, node.instanceName, node.dbPath, address(node.endpoint, persistent),
        // Only etcd treats connectionUrl as a list. For AMQP and other
        // single URLs a comma may belong to the password, query or path.
        node.dbType === DatabaseType.ETCD ? addressList(node.connectionUrl, persistent) : address(node.connectionUrl, persistent),
        addressList(node.brokers, persistent),
        node.scheme, node.region, node.vhost,
        ssh ? [address(ssh.host, persistent), ssh.port, ssh.type] : null,
    ];
}

/** The folder is stable across restarts and password changes. Endpoint,
 * catalog and schema edits produce a different lowercase directory name. */
export function queryFolderId(node: Node): string {
    const tuple = JSON.stringify([node.key, node.dbType, endpoint(node, true), node.database, node.schema, null]);
    return createHash("sha256").update(tuple).digest("hex");
}

export function sessionKey(node: Node, sessionId?: string): string {
    return JSON.stringify([node.key, node.dbType, endpoint(node), node.database, node.schema, sessionId]);
}

// Catalogs, schemas and private operations may share the same port forward.
export function tunnelKey(node: Node): string {
    return JSON.stringify([node.key, node.dbType, endpoint(node)]);
}

/** An opaque, process-local identity for a target during one profile lifetime.
 * Tree IDs are display keys and may lose punctuation or fold distinct tuples. */
export function targetId(node: Node, scope?: string, schema = node.schema): string {
    const target = schema === node.schema ? node : { ...node, schema } as Node;
    const tuple = JSON.stringify([sessionKey(target), ProfileLifecycle.generation(node), scope]);
    return createHmac("sha256", pathKey).update(tuple).digest("hex");
}
