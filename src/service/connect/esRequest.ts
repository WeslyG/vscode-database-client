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
export function buildEsRequest(sql: string, baseUrl: string, timeout?: number): { config: AxiosRequestConfig, path: string } {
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
        config.data = body;
        config.headers = { 'Content-Type': 'application/json' };
    }
    return { config, path };
}

