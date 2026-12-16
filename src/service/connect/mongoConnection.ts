import { MongoClient, MongoClientOptions, ObjectId as MObjectId } from "mongodb";
import { FieldInfo } from "@/common/typeDef";
import { NoTransactionConnection, Row, queryCallback } from "./connection";
import { l10n } from "vscode";
import { mongoUriTls } from "@/common/mongoUriTls";
import { tlsPolicy } from "./tls";
import { MongoNodeOptions } from "@/model/interface/nodeOptions";

export class MongoConnection extends NoTransactionConnection {
    private client!: MongoClient;
    private option: MongoClientOptions;
    constructor(private node: MongoNodeOptions) {
        super("MongoDB")
        // driver 7 renamed the ssl* options to tls* and takes a single key file instead of
        // a certificate plus a key; the old names are gone, not deprecated. It also wants
        // paths rather than the certificate bytes, so it takes the policy, not the options.
        const policy = tlsPolicy(node);
        const uri = mongoUriTls(node.connectionUrl);
        const tls = uri.enabled ?? policy.enabled;
        if (tls && (uri.invalid || (uri.insecure !== undefined && uri.insecure === policy.verify))) {
            throw new Error(l10n.t("MongoDB URI conflicts with certificate verification. Remove the validation overrides from the URI."));
        }
        this.option = {
            connectTimeoutMS: this.node.connectTimeout || 5000,
            // without this the driver keeps looking for a server for its own 30 s,
            // whatever connect timeout the form says
            serverSelectionTimeoutMS: this.node.connectTimeout || 5000,
            waitQueueTimeoutMS: this.node.requestTimeout,
            tls,
            // tlsInsecure cannot be combined with tlsAllowInvalidCertificates.
            ...(tls && {
                rejectUnauthorized: policy.verify,
                tlsCAFile: policy.caPath,
                tlsCertificateKeyFile: policy.certPath,
            }),
        } as MongoClientOptions;
    }

    /**
     * The URL a replica set needs: every member, plus the set name.
     *
     * A single host cannot express a replica set, and the old connector only took a full
     * connection string. The host field now accepts a comma separated list, the set name
     * goes into replicaSet, and a connection string still wins over both.
     */
    public buildUrl(node: MongoNodeOptions = this.node): string {
        if (node.connectionUrl) {
            return node.connectionUrl;
        }
        const hosts = String(node.host || "")
            .split(/[,;\s]+/)
            .map((part) => part.trim())
            .filter((part) => part.length > 0);
        const defaultPort = Number(node.port) || 27017;
        const withPorts = (hosts.length ? hosts : ["127.0.0.1"]).map((part) => {
            const [name, explicitPort] = part.split(":");
            return explicitPort ? `${name}:${explicitPort}` : `${name}:${defaultPort}`;
        });
        const credentials = (node.user || node.password)
            ? `${encodeURIComponent(String(node.user))}:${encodeURIComponent(String(node.password))}@`
            : "";
        const replicaSet = node.replicaSet ? `/?replicaSet=${encodeURIComponent(node.replicaSet)}` : "";
        return `mongodb://${credentials}${withPorts.join(",")}${replicaSet}`;
    }

    connect(callback: (err: Error | null) => void): void {
        const url = this.buildUrl();
        // driver 7 has no static connect(url, options, callback): the client is created
        // first and connect() is awaited
        this.client = new MongoClient(url, this.option);
        this.client.connect().then(
          () => {
            this.connected = true;
            callback(null)
          },
          (err: Error) => callback(err)
        )
      }

    run(callback: (client: MongoClient) => void) {

        callback(this.client)
    }


    end(): void {
        this.connected = false;
        void this.client?.close();
    }

    /**
     * The driver already knows: its topology says whether a server is connected, and it keeps
     * saying "connected" while the server is silent - but the moment it gives up, this flips.
     * The flag alone said true for the whole 15.5 s the monitor took to notice.
     */
    isAlive(): boolean {
        if (!super.isAlive()) {
            return false;
        }
        const topology = (this.client as unknown as { topology?: { isConnected?: () => boolean } })?.topology;
        return typeof topology?.isConnected === "function" ? topology.isConnected() : true;
    }

    /** A ping is the cheapest thing the server answers, and it goes through the same topology. */
    async probe(): Promise<boolean> {
        if (!this.connected) {
            return false;
        }
        const database = this.client.db(this.node.database || "admin");
        await database.admin().ping();
        return true;
    }
    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: unknown, callback?: queryCallback): void;
    async query(sql: string, values?: unknown, callback?: queryCallback) {
        if (!callback && values instanceof Function) {
            callback = values as queryCallback;
        }
        if (!callback) {
            // results are only delivered through the callback
            return;
        }
        if (sql == 'show dbs') {
            this.client.db().admin().listDatabases().then((res) => {
                callback(null, res.databases.map((db: { name: string }) => ({ Database: db.name })))
            })
        } else {
            try {
                // The query text is JavaScript, evaluated here, in the extension host process.
                //
                // `db('demo').collection('items').find({})` is not a query language we parse: it is
                // the driver's own API, so the connector hands it to eval with `this.client.` in
                // front. The boundary that matters is where the text comes from - only the query
                // editor the person is typing in, and statements this extension builds itself
                // (opening a document, listing collections). Nothing from the database, from a file
                // or from a remote peer is ever evaluated.
                //
                // It is not a sandbox. The text runs with the privileges of the extension host:
                // anything JavaScript can reach there - process, the module loader, the file
                // system through the driver - is reachable from a query. Treat a pasted Mongo
                // query with the same suspicion as a pasted shell command. A real sandbox would
                // need a child process or a vm context; that is not implemented.
                const result = await eval('this.client.' + sql)
                if (result == null) {
                    callback(null)
                } else if (Number.isInteger(result)) {
                    callback(null, result)
                } else if (typeof result === "boolean") {
                    // drop() and friends answer true/false; without this they fell into the
                    // document branch and the user got "finish the query with .toArray()"
                    callback(null, { affectedRows: result ? 1 : 0 })
                } else if (MongoConnection.affectedRowsOf(result) != undefined) {
                    callback(null, { affectedRows: MongoConnection.affectedRowsOf(result) })
                } else {
                    this.handleSearch(sql, result, callback)
                }
            } catch (error) {
                callback(error instanceof Error ? error : new Error(String(error)))
            }
        }
    }



    /**
     * Driver 7 answers a write with an acknowledged result, not a count: insertOne gives
     * an insertedId, update* gives matchedCount/modifiedCount, and only insertMany and
     * delete* still carry a plain count. The grid wants one number for all of them.
     */
    private static affectedRowsOf(result: Record<string, unknown>): number | undefined {
        if (typeof result.insertedCount === "number") return result.insertedCount;
        if (typeof result.deletedCount === "number") return result.deletedCount;
        if (typeof result.modifiedCount === "number") return result.modifiedCount;
        if (typeof result.matchedCount === "number") return result.matchedCount;
        if (result.insertedId !== undefined) return 1;
        if (result.acknowledged === true) return 1;
        return undefined;
    }

    private async handleSearch(sql: string, data: Record<string, unknown>[], callback: queryCallback) {
        let fields: FieldInfo[] | null = null;
        if (!Array.isArray(data)) {
            // find() returns a cursor; only toArray() gives the rows the grid can draw
            callback(new Error(`${sql} did not return documents; finish the query with .toArray()`));
            return;
        }

        let rows = data.map((document: Record<string, unknown>) => {
            if (!fields) {
                fields = [];
                for (const key in document) {
                    fields.push({ name: key, type: 'text', nullable: 'YES' } as unknown as FieldInfo);
                }
            }
            let row: Row = {};
            for (const key in document) {
                row[key] = document[key];
                if (row[key] instanceof MObjectId) {
                    row[key] = `ObjectID('${row[key]}')`;
                } else if (row[key] instanceof Object) {
                    row[key] = JSON.stringify(row[key]);
                }
            }
            return row;
        });
        callback(null, rows, fields || []);
    }

}

export function ObjectID(objectId: string) {
    return new MObjectId(objectId)
}
