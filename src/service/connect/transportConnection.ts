import { Console } from "@/common/Console";
import { NoTransactionConnection } from "./connection";

/**
 * The part of a file-tree connection that is the same for every transport.
 *
 * FTP and SMB talk to their servers differently - one reports through events, the other through
 * callbacks; one can log in again on the same client, the other needs a new one - but the rules
 * around that are identical: one login at a time, a bounded wait for it, a flag that means the
 * socket is gone, and a way to wake the requests that are waiting on it. Those rules live here;
 * a transport supplies only the four things it alone knows.
 */
export abstract class TransportConnection extends NoTransactionConnection {

    private pending: ((error: Error | null) => void) | undefined;
    private watchdog: NodeJS.Timeout | undefined;
    /** Requests waiting on the server: a socket that dies has to wake them at once. */
    private listeners = new Set<() => void>();

    protected constructor(engineName: string, private readonly loginTimeoutMs: number) {
        super(engineName);
    }

    /** "user@host:port", without the password, for a log line. */
    public abstract target(): string;

    /** What the login is, for the debug log: never the password. */
    protected abstract describeLogin(): Record<string, unknown>;

    /** Start a login and report through `report`. A dead client must be replaced here. */
    protected abstract login(report: (error: Error | null) => void): void;

    /** Is the client's socket still usable? */
    protected abstract clientAlive(): boolean;

    /** Drop the socket, best effort. */
    protected abstract destroyClient(): void;

    /** Close the client politely, best effort. */
    protected abstract closeClient(): void;

    /**
     * Tells the requests in flight that the session is gone. Returns the way to stop listening,
     * which every settled request does, so the set does not grow.
     */
    public onClose(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /**
     * Marks the session unusable and drops the socket.
     *
     * A request that never got an answer leaves the client's queue holding it: without this
     * every later request waits for the same timeout again, so one dead socket turned into a
     * row where every click froze for half a minute.
     */
    public markDead(): void {
        this.dead = true;
        this.connected = false;
        try {
            this.destroyClient();
        } catch (_error) {
            // already gone
        }
        this.wake();
    }

    /**
     * A dropped session can leave `connected` true and every request unanswered, so the flag
     * alone is not enough: the manager kept handing out a dead connection and every click hung.
     */
    public isAlive(): boolean {
        return !this.dead && this.connected && this.clientAlive();
    }

    /** Called by a transport when it sees the socket go away. */
    protected dropSession(reason: string): void {
        if (this.dead) {
            return;
        }
        this.dead = true;
        this.connected = false;
        Console.info(`${this.engineName.toLowerCase()} ${this.target()}: ${reason}`);
        this.wake();
    }

    private wake(): void {
        for (const listener of [...this.listeners]) {
            try {
                listener();
            } catch (_error) {
                // a waiter that throws must not keep the others from hearing it
            }
        }
    }

    /** Reports the outcome of a login that the transport started. */
    protected reportLogin(error: Error | null): void {
        this.pending?.(error);
    }

    public connect(callback: (error: Error | null) => void): void {
        if (this.connected && this.isAlive()) {
            callback(null);
            return;
        }
        const name = this.engineName.toLowerCase();
        const span = Console.span(`${name} connect ${this.target()}`);
        Console.detail(`${name} connect`, this.describeLogin());
        let settled = false;
        const settle = (error: Error | null) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(this.watchdog);
            this.watchdog = undefined;
            this.pending = undefined;
            if (error) {
                this.dead = true;
                this.connected = false;
                span.failed(error);
            } else {
                this.dead = false;
                this.connected = true;
                span.done();
            }
            callback(error);
        };
        this.pending = settle;
        // the client libraries bound the TCP connect, not the login: a server that accepts the
        // socket and then says nothing left the row spinning forever
        this.watchdog = setTimeout(() => {
            this.markDead();
            settle(new Error(`${this.engineName} ${this.target()} did not finish the login within ${Math.round(this.loginTimeoutMs / 1000)} s.`));
        }, this.loginTimeoutMs);
        try {
            this.login(settle);
        } catch (error) {
            settle(error as Error);
        }
    }

    public end(): void {
        this.connected = false;
        this.dead = true;
        try {
            this.closeClient();
        } catch (_error) {
            // closing a session the server already dropped is not an error worth raising
        }
        try {
            this.destroyClient();
        } catch (_error) {
            // already gone
        }
        Console.info(`${this.engineName.toLowerCase()} closed ${this.target()}`);
    }
}
