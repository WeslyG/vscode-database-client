import { DatabaseType } from "../common/constants";
import type { Node } from "../model/interface/node";

// A comma starts another full URL only when followed by a scheme and ://.
// Other commas can belong to a password or virtual host.
const urlBoundary = /,\s*(?=[a-z][a-z\d+.-]*:\/\/)/i;

function stripUserinfo(endpoint: string) {
    // Limit userinfo removal to the authority. Both commas and @ are
    // significant in a path, including a RabbitMQ virtual host.
    const scheme = endpoint.match(/^(?:[a-z][a-z\d+.-]*:)?\/\//i)?.[0] ?? "";
    const rest = endpoint.slice(scheme.length);
    const slash = rest.indexOf("/");
    const authority = slash < 0 ? rest : rest.slice(0, slash);
    const path = rest.slice(authority.length);

    return scheme + authority.slice(authority.lastIndexOf("@") + 1) + path;
}

function address(value?: string) {
    // In a single-address field even a full URL can be part of a query or
    // fragment. Discard that suffix before handling pasted URL lists.
    if (!value) return value;
    const endpoint = value.trim().split(/[?#]/, 1)[0];
    return endpoint.split(urlBoundary).map(stripUserinfo).join(",");
}

function addressList(value?: string, separator = /,/) {
    // Separate full URLs first, then strip credentials and query values before
    // splitting plain host lists. A bare suffix of a query is not a host.
    return value?.split(urlBoundary)
        .flatMap(part => address(part)?.split(separator).map(host => host.trim()));
}

function host(node: Node) {
    switch (node.dbType) {
        case DatabaseType.ETCD:
        case DatabaseType.KAFKA:
        case DatabaseType.ZOOKEEPER:
            return addressList(node.host);
        case DatabaseType.MONGO_DB:
        case DatabaseType.CASSANDRA:
        case DatabaseType.REDIS:
            return addressList(node.host, /[,;\s]+/);
        default:
            return address(node.host);
    }
}

function endpoint(node: Node) {
    const ssh = node.usingSSH && node.ssh;
    return [
        host(node), node.port, node.instanceName, node.dbPath, address(node.endpoint),
        // Only etcd treats connectionUrl as a list. For AMQP and other
        // single URLs a comma may belong to the password, query or path.
        node.dbType === DatabaseType.ETCD ? addressList(node.connectionUrl) : address(node.connectionUrl),
        addressList(node.brokers),
        node.scheme, node.region, node.vhost,
        ssh ? [address(ssh.host), ssh.port, ssh.type] : null,
    ];
}

export function sessionKey(node: Node, sessionId?: string): string {
    return JSON.stringify([node.key, node.dbType, endpoint(node), node.database, node.schema, sessionId]);
}

// Catalogs, schemas and private operations may share the same port forward.
export function tunnelKey(node: Node): string {
    return JSON.stringify([node.key, node.dbType, endpoint(node)]);
}
