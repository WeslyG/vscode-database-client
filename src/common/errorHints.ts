/**
 * Turns the driver's own words into something a person can act on.
 *
 * "All host(s) tried for query failed" is what a Cassandra driver says when no node answered:
 * the server is down, or the connection object still points at a container that has been
 * recreated since. Neither is guessable from that sentence, and the panel only has room for a
 * line or two, so the endpoint and the likely reason go first and the original stays in
 * parentheses.
 */
export function describeQueryError(error: unknown, node?: { host?: string; port?: number | null }): string {
    const original = error instanceof Error ? error.message : String(error ?? "");
    const endpoint = node?.host ? (node.port ? `${node.host}:${node.port}` : node.host) : "";

    if (/All host\(s\) tried for query failed|NoHostAvailable/i.test(original)) {
        const where = endpoint ? ` at ${endpoint}` : "";
        return `No node answered${where}. The server may be down, or the saved connection may point at a host that has been replaced - refresh the connection and try again. (${original})`;
    }
    if (/ECONNREFUSED/i.test(original)) {
        const where = endpoint ? ` at ${endpoint}` : "";
        return `Connection refused${where}: nothing is listening there. (${original})`;
    }
    return original;
}
