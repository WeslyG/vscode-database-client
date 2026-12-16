import { EventEmitter } from "events";
import { IConnection } from "../connection";
import { IpoolConnection, pcStatus } from "./poolConnection";

export abstract class ConnectionPool<T> extends IConnection {
    private static readonly MAX_RETRIES = 3;
    private static readonly RETRY_DELAY_MS = 200;
    private connections: IpoolConnection<T>[] = [];
    /** Why the last connection attempt failed; the caller reports it instead of guessing. */
    public lastError?: Error;
    private waitQueue: Array<(connection: IpoolConnection<T>) => void> = [];

    protected get capacity() { return 1; }

    public getConnection(callback?: (connection: IpoolConnection<T>) => void): Promise<IpoolConnection<T>> {
        return new Promise(resolve => {
            const serve = (entry: IpoolConnection<T>) => {
                resolve(entry);
                callback?.(entry);
            };
            if (this.dead) {
                serve(new IpoolConnection(-1, pcStatus.PEENDING));
                return;
            }
            const free = this.connections.find(entry => entry?.status === pcStatus.FREE);
            if (free) {
                // A synchronous callback can immediately release or request another entry.
                free.status = pcStatus.BUSY;
                serve(free);
                return;
            }
            this.waitQueue.push(serve);
            this.fill();
        });
    }

    public hasConnection(): boolean {
        return this.connections.some(entry => entry?.actual != null);
    }

    protected fill() {
        if (this.dead) return;
        const pending = this.connections.filter(entry => entry.status === pcStatus.PEENDING).length;
        if (pending >= this.waitQueue.length) return;
        for (let i = 0; i < this.capacity; i++) {
            if (this.connections[i]) continue;
            const entry = new IpoolConnection<T>(i, pcStatus.PEENDING);
            this.connections[i] = entry;
            this.createConnection(entry, 1);
            return;
        }
    }

    private createConnection(entry: IpoolConnection<T>, attempt: number): void {
        if (this.connections[entry.id] !== entry) return;
        const retry = (error: unknown) => {
            this.lastError = error instanceof Error ? error : new Error(String(error));
            if (attempt < ConnectionPool.MAX_RETRIES) {
                setTimeout(() => this.createConnection(entry, attempt + 1), ConnectionPool.RETRY_DELAY_MS * attempt);
                return;
            }
            delete this.connections[entry.id];
            // A failed login must also wake callers queued behind the first.
            for (const waiter of this.waitQueue.splice(0)) waiter(entry);
        };
        try {
            this.newConnection((err, con) => {
                if (this.connections[entry.id] !== entry) {
                    if (con) this.closeActual(con);
                    return;
                }
                if (err) {
                    retry(err);
                    return;
                }
                entry.actual = con;
                if (con instanceof EventEmitter) {
                    con.on("error", () => this.endConnnection(entry));
                    con.on("end", () => this.endConnnection(entry));
                }
                this.serveNext(entry);
            });
        } catch (error) {
            retry(error);
        }
    }

    protected abstract newConnection(callback: (err: Error | null, connection: T) => void): void;

    public release(entry: IpoolConnection<T>): void {
        if (this.connections[entry.id] !== entry || entry.status !== pcStatus.BUSY) return;
        this.serveNext(entry);
    }

    private serveNext(entry: IpoolConnection<T>): void {
        if (!this.waitQueue.length && entry.id >= this.capacity) {
            this.endConnnection(entry);
            return;
        }
        const waiter = this.waitQueue.shift();
        entry.status = waiter ? pcStatus.BUSY : pcStatus.FREE;
        waiter?.(entry);
    }

    protected closeActual(actual: T): void {
        (actual as { end(): void }).end();
    }

    public endConnnection(entry: IpoolConnection<T>): void {
        if (this.connections[entry.id] !== entry) return;
        // Detach before close: an end event or a late reply may arrive synchronously.
        delete this.connections[entry.id];
        try {
            if (entry.actual) this.closeActual(entry.actual);
        } catch {
            // A broken socket must not block other waiters.
        }
        if (this.waitQueue.length) this.fill();
    }

    public end() {
        this.dead = true;
        this.lastError = new Error("Connection is dead!");
        for (const entry of this.connections) {
            if (entry) this.endConnnection(entry);
        }
        for (const waiter of this.waitQueue.splice(0)) waiter(new IpoolConnection(-1, pcStatus.PEENDING));
    }
}
