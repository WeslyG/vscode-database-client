import axios, { AxiosRequestConfig } from "axios";
import * as https from "https";
import { Node } from "@/model/interface/node";
import { FieldInfo } from "@/common/typeDef";
import { NoTransactionConnection, Row, queryCallback } from "./connection";
import { buildEsRequest } from "./esRequest";
import { EsIndexGroup } from "@/model/es/model/esIndexGroupNode";
import { Console } from "@/common/Console";
import { buildTlsOptions } from "./tls";

interface EsHit {
    _index?: string;
    _type?: string;
    _id?: string;
    _score?: number;
    _source?: Record<string, unknown>;
    highlight?: Record<string, unknown[]>;
}

interface EsSearchResponse {
    hits: {
        hits: EsHit[];
        total: number | { value: number };
    };
}

export class EsConnection extends NoTransactionConnection {

    private url: string;
    /** Elasticsearch 6 still has mapping types and wants `_type` in a bulk action */
    private bulkNeedsType: boolean = false;
    /** TLS settings the connection form already collects; a cluster behind a self-signed
     * certificate is the normal case, and without this every request failed with
     * "self signed certificate in certificate chain" */
    private httpsAgent?: https.Agent;
    constructor(private opt: Node) {
        super("Elasticsearch")
        this.url = opt.esUrl || opt.host
        if (!this.url.match(/^(http|https):/)) {
            // "Use SSL" picks the scheme when the URL field holds only host:port
            this.url = `${opt.useSSL ? "https" : (opt.scheme || "http")}://${this.url}`;
        }
        if (this.url.startsWith("https:")) {
            // the URL decides the scheme, so TLS is on whenever the agent is built
            this.httpsAgent = new https.Agent(buildTlsOptions(opt, { enabled: true }) || {});
        }
    }

    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: unknown, callback?: queryCallback): void;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        if (!callback && values instanceof Function) {
            callback = values as queryCallback;
        }
        if (!callback) {
            // results are only delivered through the callback, there is no streaming path
            return;
        }
        const { config, path } = buildEsRequest(sql, this.url, this.opt.connectTimeout, this.bulkNeedsType);

        this.bindAuth(config);
        this.bindTls(config);

        axios(config).then(async ({ data }) => {
            if (values == "dontParse") {
                callback(null, data)
                return;
            }
            // an empty index answers count 0, and 0 is falsy: the row was never built, the
            // raw {count: 0} went to the grid, and the count came out as nothing
            if (data.count !== undefined && data.count !== null) {
                callback(null, [{ count: data.count }], [{ name: 'count', nullable: 'YES' } as unknown as FieldInfo])
            } else if (data.items || data?.result == 'created' || data?.result == 'updated' || data?.result == 'deleted') {
                // Elasticsearch is near real time: a document is searchable about a second
                // after the write. The grid reloads the moment the write returns, so it
                // showed the old contents - an insert looked like it had not happened.
                await this.refreshTouchedIndexes(path, data)
                callback(null, { affectedRows: data.items ? data.items.length : 1 })
            } else if (data?.hits?.hits) {
                this.handleSearch(path, data, callback);
            } else {
                callback(null, data)
            }
        }).catch(err => {
            const reason = err?.response?.data?.error?.reason || err?.response?.data?.error;
            if (reason) {
                callback(new Error(reason))
                return;
            }
            Console.error(err)
            callback(err)
        })
    }
    /**
     * Ask the index a write touched to refresh, so the reload that follows sees the change.
     * Best effort: a server that refuses the refresh must not turn a good write into an error.
     */
    private async refreshTouchedIndexes(path: string, data: unknown): Promise<void> {
        const indexes = new Set<string>()
        const fromPath = path.match(/^\/([^/_?][^/?]*)\//)
        if (fromPath) {
            indexes.add(fromPath[1])
        }
        const items = (data as { items?: Array<Record<string, { _index?: string }>> })?.items
        for (const item of items || []) {
            for (const action of Object.keys(item || {})) {
                const index = item[action]?._index
                if (index) {
                    indexes.add(index)
                }
            }
        }
        for (const index of indexes) {
            const config: AxiosRequestConfig = { method: 'post', url: `${this.url}/${index}/_refresh`, timeout: this.opt.connectTimeout }
            this.bindAuth(config)
            this.bindTls(config)
            try {
                await axios(config)
            } catch (error) {
                Console.error(`refresh of ${index} failed: ${error}`)
            }
        }
    }

    /** Hand axios the agent that trusts what the connection was told to trust. */
    bindTls(config: AxiosRequestConfig): void {
        if (this.httpsAgent) {
            config.httpsAgent = this.httpsAgent;
        }
    }

    bindAuth(config: AxiosRequestConfig) {
        if (this.opt.esAuth == 'account' && this.opt.user && this.opt.password) {
            config.auth = {
                username: this.opt.user,
                password: this.opt.password
            }
        } else if (this.opt.esAuth == 'token' && this.opt.esToken) {
            if (config.headers) {
                config.headers.Authorization = this.opt.esToken;
            } else {
                config.headers = {
                    Authorization: this.opt.esToken
                }
            }
        }
    }
    private async handleSearch(path: string, data: EsSearchResponse, callback: queryCallback) {
        let fields: FieldInfo[] | null = null;

        let rows = data.hits.hits.map((hit: EsHit) => {
            if (!fields) {
                fields = [];
                for (const key in hit._source) {
                    fields.push({ name: key, type: 'text', nullable: 'YES' } as unknown as FieldInfo);
                }
            }
            let row: Row = { _index: hit._index, _type: hit._type, _id: hit._id, _score: hit._score };
            for (const key in hit._source) {
                row[key] = hit._source[key];
                if (row[key] instanceof Object) {
                    row[key] = JSON.stringify(row[key]);
                }
            }
            if (hit.highlight) {
                for (const key in hit.highlight) {
                    row[key] = hit.highlight[key].map((hv: unknown) => {
                        if (hv instanceof Object) return JSON.stringify(hv);
                        // join() renders null and undefined as an empty string
                        return hv == null ? "" : String(hv);
                    }).join(",")
                }
            }
            return row;
        });
        if (!fields) {
            const indexName = path.split('/')[1];
            const indexNode = (await new EsIndexGroup(this.opt).getChildren()).filter(node => node.label == indexName)[0]
            fields = (await indexNode?.getChildren())?.map((node: { label?: unknown; type?: unknown }) => {
                return { name: node.label, type: node.type, nullable: 'YES' };
            }) as unknown as FieldInfo[];
        }
        fields = fields ?? [];
        fields.unshift({ name: "_id" } as unknown as FieldInfo, { name: "_score" } as unknown as FieldInfo);
        const total = typeof data.hits.total === "number" ? data.hits.total : data.hits.total.value;
        callback(null, rows, fields, total);
    }

    connect(callback: (err: Error | null) => void): void {
        const config: AxiosRequestConfig = {};
        this.bindAuth(config)
        this.bindTls(config)
        // the root endpoint answers with the version, and a bulk action's shape depends on
        // it: 6 needs _type, 8 rejects it
        axios.get(`${this.url}/`, config).then(res => {
            // OpenSearch numbers its versions its own way: 2.x is a fork of Elasticsearch
            // 7.10, so "major <= 6" says nothing about whether types exist. The
            // distribution field is what tells them apart.
            const version = res.data?.version || {}
            const major = Number(String(version.number || "").split(".")[0]) || 0
            this.bulkNeedsType = major === 6 && version.distribution !== "opensearch"
            this.connected = true;
            callback(null)
        }).catch(err => {
            callback(err)
        })

    }
    /** The cluster answers HTTP: any response at all means it is there. */
    async probe(): Promise<boolean> {
        const config: AxiosRequestConfig = {
            method: "get",
            url: `${this.url.replace(/\/+$/, "")}/`,
            // a 401 or 403 is still an answer: the server is up, the credentials are the issue
            validateStatus: () => true,
        };
        this.bindAuth(config);
        this.bindTls(config);
        const response = await axios(config);
        return response.status > 0;
    }

    end(): void {
    }

}
