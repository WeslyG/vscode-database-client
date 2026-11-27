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
    const head = splitIndex == -1 ? sql : sql.substring(0, splitIndex);
    let [type, path] = head.trim().split(' ');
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
