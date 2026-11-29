/** One Elasticsearch request: a "METHOD /path" line and, optionally, a JSON body below it. */
export interface EsStatement {
    type: string;
    path: string;
    body: string | null;
}

/**
 * Splits an .es statement into its three parts.
 *
 * The query runner terminates every statement with ';' so a batch can be split, and that
 * terminator is not part of a JSON body. Leaving it in broke every body-carrying request:
 * axios sends a string that parses as JSON as-is, but a string that does not - "{...};" -
 * goes through JSON.stringify and reaches the server quoted, which answers
 * "Expected [START_OBJECT] but found [VALUE_STRING]". So the body is stripped of the
 * terminator, and of the surrounding whitespace a statement picks up on its way here.
 */
export function parseEsStatement(sql: string): EsStatement {
    const splitIndex = sql.indexOf('\n');
    // the runner terminates a statement with ';' too, and a bodyless one - GET /_cat/indices -
    // kept it in the URL: the server answered "no handler found for uri [/_cat/indices;]"
    const head = (splitIndex == -1 ? sql : sql.substring(0, splitIndex)).trim().replace(/;$/, '').trim();
    let [type, path] = head.split(/\s+/);
    if (path && path.charAt(0) != "/") {
        path = "/" + path;
    }

    let body: string | null = null;
    if (splitIndex != -1) {
        const raw = sql.substring(splitIndex + 1).trim().replace(/;$/, '').trim();
        body = raw.length ? raw : null;
    }
    return { type, path, body };
}

/**
 * Whether a statement changes an index.
 *
 * Elasticsearch is driven by request lines rather than SQL, so "insert" never appears in
 * them: a document is created with POST /index/_doc, replaced with PUT, removed with DELETE,
 * and a batch goes through /_bulk. The panel refreshes the grid when a write reports back,
 * and without this it treated every document change as a no-op.
 */
export function isEsWrite(sql: string): boolean {
    const head = String(sql || "").trim();
    if (!head) {
        return false;
    }
    const statement = parseEsStatement(head);
    if (!statement.type || !statement.path) {
        return false;
    }
    if (!["POST", "PUT", "DELETE"].includes(statement.type.toUpperCase())) {
        return false;
    }
    // POST /index/_search is a read even though it is a POST
    return !/\/_(search|count|msearch|explain|analyze|validate|field_caps|search_shards|terms_enum|mget)\b/.test(statement.path);
}

export class EsRequest {

    constructor(public type: string, public path: string, public body: string) { }

    public static build(request: string, callback: (body: EsQuery) => void): string {
        const esReq = this.parse(request)
        const obj = JSON.parse(esReq.body)
        callback(obj)
        return `${esReq.type} ${esReq.path}\n${JSON.stringify(obj)}`
    }

    public static parse(request: string): EsRequest {
        const statement = parseEsStatement(request);
        return new EsRequest(statement.type, statement.path, statement.body as string)
    }

}

export interface EsQuery {
    from?: number;
    size?: number;
    query?: unknown;
    sort?: unknown[];
    stored_fields?: unknown;
    highlight?: unknown;
}
