import type { Node } from "../model/interface/node";

// Keep the server address for URL-based drivers without storing userinfo,
// query parameters or fragments. Never carry the full connection descriptor.
function address(value?: string) {
    if (!value) return value;
    return value.split(",").map(part => {
        const endpoint = part.trim().split(/[?#]/, 1)[0];
        return endpoint.replace(/^((?:[a-z][a-z\d+.-]*:)?\/\/)?[^/]*@/i, "$1");
    });
}

function endpoint(node: Node) {
    const ssh = node.usingSSH && node.ssh;
    return [
        address(node.host), node.port, node.instanceName, node.dbPath,
        address(node.endpoint), address(node.connectionUrl), address(node.brokers),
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
