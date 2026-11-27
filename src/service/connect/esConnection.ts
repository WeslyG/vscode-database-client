import axios, { AxiosRequestConfig } from "axios";
import { Node } from "@/model/interface/node";
import { FieldInfo } from "@/common/typeDef";
import { IConnection, Row, queryCallback } from "./connection";
import { EsIndexGroup } from "@/model/es/model/esIndexGroupNode";
import { Console } from "@/common/Console";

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

export class EsConnection extends IConnection {

    private url: string;
    private conneted!: boolean;
    constructor(private opt: Node) {
        super()
        this.url = opt.esUrl || opt.host
        if (!this.url.match(/^(http|https):/)) {
            this.url = `${opt.scheme || "http"}://${this.url}`;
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
        const splitIndex = sql.indexOf('\n')
        let [type, path] = (splitIndex == -1 ? sql : sql.substring(0, splitIndex)).split(' ')
        if (path?.charAt(0) != "/") {
            path = "/" + path
        }
        const body = splitIndex == -1 ? null : sql.substring(splitIndex + 1) + "\n"

        let config: AxiosRequestConfig = {
            method: type,
            url: `${this.url}${path}`,
            headers: {
                'Content-Type': 'application/json',
            },
            timeout: this.opt.connectTimeout || 2000,
            responseType: 'json',
            data: body
        };

        this.bindAuth(config);

        axios(config).then(async ({ data }) => {
            if (values == "dontParse") {
                callback(null, data)
                return;
            }
            if (data.count) {
                callback(null, [{ count: data.count }], [{ name: 'count', nullable: 'YES' } as unknown as FieldInfo])
            } else if (data.items || data?.result == 'created' || data?.result == 'updated' || data?.result == 'deleted') {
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
            Console.log(err)
            callback(err)
        })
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
        const config = {};
        this.bindAuth(config)
        axios.get(`${this.url}/_cluster/health`, config).then(res => {
            this.conneted = true;
            callback(null)
        }).catch(err => {
            callback(err)
        })

    }
    beginTransaction(callback: (err: Error | null) => void): void {
    }
    rollback(): void {
    }
    commit(): void {
    }
    end(): void {
    }
    isAlive(): boolean {
        return this.conneted;
    }

}
