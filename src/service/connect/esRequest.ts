import { AxiosRequestConfig } from "axios";
import { parseEsStatement } from "@/model/es/esRequest";

/**
 * A statement is one line of "METHOD /path" and, optionally, a JSON body on the lines below.
 *
 * Elasticsearch 8 rejects a GET that carries a body - "request [GET /_cat/indices] does not
 * support having a body" - and axios sends one whenever data is set to null next to a JSON
 * content type, which is what the connector used to do for every bodyless request. So the
 * body and its content type are only attached when there is something to send; the tree
 * could not list indices against a modern server because of it.
 */
export function buildEsRequest(sql: string, baseUrl: string, timeout?: number, bulkNeedsType?: boolean): { config: AxiosRequestConfig, path: string } {
    // the statement parser also drops the ';' the query runner appends, which axios would
    // otherwise quote into the body and the server would reject as a JSON string
    const { type, path, body } = parseEsStatement(sql);

    const config: AxiosRequestConfig = {
        method: type,
        url: `${baseUrl}${path}`,
        timeout: timeout || 2000,
        responseType: 'json',
    };
    if (body) {
        const delimited = /\/_(bulk|msearch)\b/.test(path);
        config.data = prepareBody(path, body, bulkNeedsType);
        config.headers = { 'Content-Type': delimited ? 'application/x-ndjson' : 'application/json' };
        if (delimited) {
            // axios parses a JSON-typed string body and re-serialises it, which eats the
            // trailing newline a bulk body has to end with
            config.transformRequest = [(data: unknown) => data];
        }
    }
    return { config, path };
}


/**
 * The body as the server wants it.
 *
 * A bulk or multi-search body is newline delimited and has to end with a newline: the
 * statement parser trims the body, so the trailing newline the caller wrote was gone and
 * every bulk request failed with "The bulk request must be terminated by a newline".
 *
 * Elasticsearch 6 still has mapping types and refuses a bulk action without `_type`, while
 * 8 and OpenSearch 2 reject the parameter as unknown. The server decides: only a real
 * Elasticsearch 6 wants the type. OpenSearch numbers its versions differently - 2.x is a
 * fork of Elasticsearch 7.10 - so a version comparison alone gets it wrong.
 */
function prepareBody(path: string, body: string, bulkNeedsType?: boolean): string {
    if (!/\/_(bulk|msearch)\b/.test(path)) {
        return body;
    }
    let prepared = body;
    if (/\/_bulk\b/.test(path) && bulkNeedsType) {
        prepared = body.split("\n").map((line, index) => {
            // even lines are action metadata, odd lines are the documents themselves
            if (index % 2 !== 0 || !line.trim()) {
                return line;
            }
            try {
                const action = JSON.parse(line);
                for (const key of Object.keys(action)) {
                    if (action[key] && typeof action[key] === "object" && !action[key]._type) {
                        action[key]._type = "_doc";
                    }
                }
                return JSON.stringify(action);
            } catch (error) {
                return line;
            }
        }).join("\n");
    }
    return prepared.endsWith("\n") ? prepared : prepared + "\n";
}
