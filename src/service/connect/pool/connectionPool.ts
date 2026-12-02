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
    private static readonly MAX_RETRIES = 3;
    private static readonly RETRY_DELAY_MS = 200;
    private connections: IpoolConnection<T>[] = [];
    private retries = new Map<number, number>();
    /** Why the last connection attempt failed; the caller reports it instead of guessing. */
    public lastError?: Error;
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

    /**
     * Is there a driver connection in the pool that has not been torn down? `isAlive()` only
     * reports that filling started, which is true even when every attempt failed.
     */
    public hasConnection(): boolean {
        return this.connections.some((entry) => entry?.actual != null);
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
        // A driver that fails to connect calls back with an error, and one that cannot even
        // be constructed throws. Both used to retry by calling straight back into this
        // method: a synchronous throw (a missing driver, a rejected config) then recursed
        // until the stack overflowed and took the extension host with it, and an async
        // failure spun in a loop with no pause. Retries are counted and spaced out now.
        const attempt = this.retries.get(poolConnection.id) ?? 0;
        const retry = (error?: unknown) => {
            if (error) {
                this.lastError = error instanceof Error ? error : new Error(String(error));
            }
            const next = attempt + 1;
            if (next >= ConnectionPool.MAX_RETRIES) {
                this.retries.delete(poolConnection.id);
                this.connections = this.connections.filter((entry) => entry !== poolConnection);
                const waiter = this.waitQueue.shift();
                if (waiter) {
                    // the caller gets the entry back with no driver connection; query()
                    // reports that rather than waiting forever
                    waiter(poolConnection);
                }
                return;
            }
            this.retries.set(poolConnection.id, next);
            setTimeout(() => this.createConnection(poolConnection), ConnectionPool.RETRY_DELAY_MS * next);
        };
        try {
            this.newConnection((err, con) => {
                if (err) {
                    retry(err);
                    return;
                }
                this.retries.delete(poolConnection.id);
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
            retry(error);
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
