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
    // "no permission" is the one error a person can usually fix themselves, so it says what
    // was refused and what to ask for, instead of leaving a bare driver string on screen
    const denied = permissionDenial(original);
    if (denied) {
        const where = endpoint ? ` on ${endpoint}` : "";
        return `Permission denied${where}: ${denied} The connection itself works. (${original})`;
    }
    // a cluster answers with the node that owns the slot; this client is a single-node one
    const moved = /MOVED \d+ ([^\s]+)/i.exec(original);
    if (moved) {
        const where = endpoint ? ` on ${endpoint}` : "";
        return `This key lives on another node of the cluster (${moved[1]})${where}. The connection talks to one node and does not follow cluster redirects, so keys whose slot is elsewhere cannot be read or written. (${original})`;
    }
    if (/ECONNREFUSED/i.test(original)) {
        const where = endpoint ? ` at ${endpoint}` : "";
        return `Connection refused${where}: nothing is listening there. (${original})`;
    }
    // The session died while the statement was in flight. The driver's own words ("Connection
    // lost: The server closed the connection") do not tell a person that the row is now red and
    // that running the statement again reconnects - so say it.
    const lost = lostSession(original);
    if (lost) {
        const where = endpoint ? ` to ${endpoint}` : "";
        return `The connection${where} was lost (${lost}). The row is marked red; run the statement again to reconnect. (${original})`;
    }
    return original;
}

/** The driver's own sentence for a refused operation, in words that name the operation. */
function permissionDenial(message: string): string | undefined {
    // Redis and its forks: NOPERM this user has no permissions to run the 'set' command
    const redis = /NOPERM[^.]*?to (?:run|access) (?:the )?'?([^'\n]+)'?/i.exec(message);
    if (redis) {
        const command = redis[1].trim().replace(/\s+command$/, "").replace(/^the /, "");
        return `this user is not allowed to run "${command}" on this server.`;
    }
    if (/NOAUTH/i.test(message)) {
        return "the server wants a password for this connection.";
    }
    // S3 and other HTTP APIs: 403 with an AccessDenied body
    const code = /AccessDenied|Forbidden|status code 403/i.exec(message);
    if (code) {
        const action = /<Code>([^<]+)<\/Code>/.exec(message)?.[1];
        const detail = /<Message>([^<]+)<\/Message>/.exec(message)?.[1];
        const what = action && action != "AccessDenied" ? `the server refused ${action}` : "the server refused the request";
        return detail ? `${what}: ${detail}.` : `${what}.`;
    }
    // SQL engines
    const sql = /(permission denied|insufficient privilege|not authorized|access denied)/i.exec(message);
    if (sql) {
        return "this user has no rights on that object.";
    }
    return undefined;
}

/** The driver's way of saying "the session is gone", with the sentence a person can act on. */
function lostSession(message: string): string | undefined {
    if (/interrupted due to server monitor timeout|server monitor timeout/i.test(message)) {
        return "the server stopped answering";
    }
    if (/Connection lost|server closed the connection|Client network socket disconnected/i.test(message)) {
        return "the server closed the socket";
    }
    if (/ECONNRESET|socket hang up|EPIPE/i.test(message)) {
        return "the socket was reset";
    }
    if (/Topology is closed|not connected|Connection is closed|NoHostAvailable|All host\(s\) tried/i.test(message)) {
        return "no server in the cluster answered";
    }
    if (/ETIMEDOUT/i.test(message)) {
        return "the network timed out";
    }
    return undefined;
}
