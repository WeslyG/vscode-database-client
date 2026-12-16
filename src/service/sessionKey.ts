import { DatabaseType } from "../common/constants";
import type { Node } from "../model/interface/node";

// Keep the server address for URL-based drivers without storing userinfo,
// query parameters or fragments. Never carry the full connection descriptor.
function address(value?: string): string | undefined {
    if (!value) return value;
    const endpoint = value.trim().split(/[?#]/, 1)[0];
    // Limit userinfo removal to the authority. Both commas and @ are
    // significant in a path, including a RabbitMQ virtual host.
    const scheme = endpoint.match(/^(?:[a-z][a-z\d+.-]*:)?\/\//i)?.[0] ?? "";
    const rest = endpoint.slice(scheme.length);
    const slash = rest.indexOf("/");
    const authority = slash < 0 ? rest : rest.slice(0, slash);
    const path = rest.slice(authority.length);

    // A list can also be pasted into a single-address field. Only look
    // for another scheme before reaching the first URL's path.
    if (path.startsWith("//") && /,\s*[a-z][a-z\d+.-]*:$/i.test(authority)) {
        return endpoint.split(/,\s*(?=[a-z][a-z\d+.-]*:\/\/)/i).map(address).join(",");
    }
    return scheme + authority.slice(authority.lastIndexOf("@") + 1) + path;
}

function addressList(value?: string, separator = /,/) {
    // Separate full URLs first, then strip credentials and query values before
    // splitting plain host lists. A bare suffix of a query is not a host.
    return value?.split(/,\s*(?=[a-z][a-z\d+.-]*:\/\/)/i)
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
