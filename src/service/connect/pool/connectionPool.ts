import { EventEmitter } from "events";
import { IConnection } from "../connection";
import { IpoolConnection, pcStatus } from "./poolConnection";

/**
 * The pooled drivers are torn down through `end`; it is not part of the abstract
 * connection type, so it is narrowed here instead of being reached through `any`.
 */
interface IEndableConnection {
    end(): void;
}

function closeActual(actual: unknown): void {
    (actual as IEndableConnection).end();
}

export abstract class ConnectionPool<T> extends IConnection {
    private connections: IpoolConnection<T>[] = [];
    private conneted!: boolean;
    private waitQueue: Array<((connection: IpoolConnection<T>) => void) | undefined> = [];

    constructor() {
        super()
    }

    public async getConnection(callback?: (connection: IpoolConnection<T>) => void): Promise<IpoolConnection<T>> {
        for (let i = 0; i < this.connections.length; i++) {
            const connection = this.connections[i];
            if (connection && connection.status == pcStatus.FREE) {
                if (callback)
                    callback(connection)
                connection.status = pcStatus.BUSY
                return connection
            }
        }
        this.waitQueue.push(callback)
        this.fill()
        // a queued caller is served by the callback once the pool has a connection
        return undefined as unknown as IpoolConnection<T>
    }


    public isAlive(): boolean {
        return this.conneted;
    }

    public async fill() {
        this.conneted = true;
        const amount = 1
        for (let i = 0; i < amount; i++) {
            if (this.connections[i]) continue;
            const poolConnection = new IpoolConnection<T>(i, pcStatus.PEENDING);
            this.connections.push(poolConnection)
            this.createConnection(poolConnection)
        }
    }
    private createConnection(poolConnection: IpoolConnection<T>): void {
        try {
            this.newConnection((err, con) => {
                if (err) {
                    this.createConnection(poolConnection)
                    return;
                }
                poolConnection.actual = con
                if (con instanceof EventEmitter) {
                    con.on("error", () => {
                        this.endConnnection(poolConnection)
                    })
                    con.on("end", () => {
                        this.endConnnection(poolConnection)
                    })
                }
                const waiter = this.waitQueue.shift()
                if (waiter) {
                    poolConnection.status = pcStatus.BUSY
                    waiter(poolConnection)
                } else {
                    poolConnection.status = pcStatus.FREE
                }
            })
        } catch (error) {
            this.createConnection(poolConnection)
        }
    }

    protected abstract newConnection(callback: (err: Error, connection: T) => void): void;
    public release(poolConnection: IpoolConnection<T>): void {
        poolConnection.status = pcStatus.FREE
        const waiter = this.waitQueue.shift()
        if (waiter) {
            poolConnection.status = pcStatus.BUSY
            waiter(poolConnection)
        }
    }
    public endConnnection(poolConnection: IpoolConnection<T>): void {
        try {
            closeActual(poolConnection.actual);
        } catch (error) {
            // the pool entry is dropped below whether or not the socket closes
        }
        delete this.connections[poolConnection.id];
    }
    public end() {
        for (let i = 0; i < this.connections.length; i++) {
            const con = this.connections[i];
            if (con?.actual) {
                closeActual(con.actual)
            }
        }
    }
}
