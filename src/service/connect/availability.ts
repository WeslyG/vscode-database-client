import { Console } from "@/common/Console";
/**
 * Whether a connection can be reached, and how hard we are allowed to try.
 *
 * The tree asks for a connection every time a branch is expanded, and a workspace can hold a
 * hundred connections. When the network is gone - a laptop off the VPN, for one - every one
 * of them fails, and a naive retry loop turns that into a hundred sockets and a frozen window.
 * So the rules live here, in one place:
 *
 * - one attempt at a time per connection, shared by everyone who asks;
 * - a background attempt gets a single try and a short timeout, and never retries;
 * - a forced attempt - the user clicked - may retry, at most five times, with a growing
 *   timeout and a randomised pause between tries;
 * - a connection that just failed stays quiet for a while, and background callers get the
 *   cached error instead of a new socket.
 */

export type AvailabilityState = "idle" | "connecting" | "online" | "offline";

export interface AvailabilitySnapshot {
    state: AvailabilityState;
    /** Tries made in the burst that produced the current state. */
    attempts: number;
    /** The last failure, ready to show. */
    lastError?: string;
    /** When a background attempt may run again; a forced one ignores it. */
    nextRetryAt?: number;
    /** When the state last changed, for "offline for 2 min" style text. */
    changedAt: number;
}

/** The retry rules. Exported so a test can state them without copying the numbers. */
export const RetryPolicy = {
    /** Total tries of a forced connect, the first one included. */
    maxAttempts: 5,
    /** Pause before the second try; each further pause doubles it. */
    baseDelayMs: 400,
    /** No pause grows past this, so a burst stays bounded in time. */
    maxDelayMs: 8000,
    /** A forced connect waits this long between bursts before it may try again. */
    cooldownMs: 30000,
    /** Attempts that may run at once across every connection. */
    maxConcurrent: 3,
} as const;

/**
 * Pause before attempt number `attempt` (1-based: the pause after the first failure).
 * Exponential, capped, and jittered so a hundred connections that failed together do not
 * come back together.
 */
export function retryDelay(attempt: number, random: () => number = Math.random): number {
    const step = Math.max(1, Math.floor(attempt));
    const exponential = RetryPolicy.baseDelayMs * Math.pow(2, step - 1);
    const capped = Math.min(exponential, RetryPolicy.maxDelayMs);
    // 60%..140% of the nominal pause
    return Math.round(capped * (0.6 + 0.8 * random()));
}

/**
 * How long attempt number `attempt` (1-based) may take. It grows, because a server that
 * answered slowly once deserves a little longer the next time, but it is capped so a dead
 * host cannot hold a caller for a minute.
 */
export function attemptTimeout(attempt: number, baseTimeout: number): number {
    const base = Number.isFinite(baseTimeout) && baseTimeout > 0 ? baseTimeout : 5000;
    const grown = base + (Math.max(1, Math.floor(attempt)) - 1) * 2000;
    return Math.min(grown, 15000);
}

/** The cooldown a failed burst leaves behind, jittered like the pauses. */
export function cooldownAfterFailure(random: () => number = Math.random): number {
    return Math.round(RetryPolicy.cooldownMs * (0.8 + 0.4 * random()));
}

const idle = (): AvailabilitySnapshot => ({ state: "idle", attempts: 0, changedAt: Date.now() });

/**
 * The availability of every connection, keyed the way the connection cache is keyed.
 * It holds no sockets, only what the tree and the status bar need to draw.
 */
export class AvailabilityRegistry {
    private static entries = new Map<string, AvailabilitySnapshot>();
    private static listeners: Array<(key: string, snapshot: AvailabilitySnapshot) => void> = [];

    public static get(key: string): AvailabilitySnapshot {
        return this.entries.get(key) || idle();
    }

    public static markConnecting(key: string, attempts: number): AvailabilitySnapshot {
        return this.set(key, { state: "connecting", attempts, lastError: undefined, nextRetryAt: undefined });
    }

    public static markOnline(key: string): AvailabilitySnapshot {
        return this.set(key, { state: "online", attempts: 0, lastError: undefined, nextRetryAt: undefined });
    }

    public static markOffline(key: string, error: unknown, attempts: number, cooldownMs = cooldownAfterFailure()): AvailabilitySnapshot {
        return this.set(key, {
            state: "offline",
            attempts,
            lastError: messageOf(error),
            nextRetryAt: Date.now() + cooldownMs,
        });
    }

    public static clear(key: string): void {
        if (this.entries.delete(key)) {
            this.notify(key);
        }
    }

    /** True when a background caller should be told "not now" instead of opening a socket. */
    public static isCoolingDown(key: string, now = Date.now()): boolean {
        const entry = this.get(key);
        return entry.state === "offline" && !!entry.nextRetryAt && entry.nextRetryAt > now;
    }

    public static onDidChange(listener: (key: string, snapshot: AvailabilitySnapshot) => void): void {
        this.listeners.push(listener);
    }

    private static set(key: string, patch: Partial<AvailabilitySnapshot>): AvailabilitySnapshot {
        const previous = this.get(key);
        const next: AvailabilitySnapshot = { ...previous, ...patch, changedAt: Date.now() };
        this.entries.set(key, next);
        // only a real change is announced. Every attempt marks connecting and then online, and
        // a listener that redraws the panel on each of those would re-list every open branch,
        // which connects again, which marks again: the panel would spin forever.
        if (previous.state !== next.state || previous.lastError !== next.lastError) {
            // the state history is what explains a red row after the fact
            const reason = next.lastError ? `: ${next.lastError}` : "";
            Console.debug(`availability ${key}: ${previous.state} -> ${next.state}${reason}${next.attempts ? ` (attempt ${next.attempts})` : ""}`);
            this.notify(key);
        }
        return next;
    }

    private static notify(key: string): void {
        const snapshot = this.get(key);
        for (const listener of this.listeners) {
            try {
                listener(key, snapshot);
            } catch (_error) {
                // a listener that throws must not break the connection it is drawing
            }
        }
    }
}

/**
 * A cap on connection attempts in flight. Without it, expanding a saved tree or reloading the
 * window opens one socket per connection at once, and a network that is merely slow turns
 * into a network that is saturated.
 */
export class AttemptLimiter {
    private static running = 0;
    private static queue: Array<{ run: () => void; forced: boolean }> = [];

    public static get inFlight(): number {
        return this.running;
    }

    /** Runs `task` when a slot is free; a forced task goes ahead of the queued background ones. */
    public static run<T>(task: () => Promise<T>, forced = false): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            const start = () => {
                this.running++;
                // the slot is released before the caller hears the answer, so a caller that
                // inspects the limiter right after an await sees the truth
                task().then(
                    (value) => {
                        this.release();
                        resolve(value);
                    },
                    (error) => {
                        this.release();
                        reject(error);
                    },
                );
            };
            if (this.running < RetryPolicy.maxConcurrent) {
                start();
                return;
            }
            const entry = { run: start, forced };
            if (forced) {
                // the user is waiting: jump the background queue, but never past another click
                const index = this.queue.findIndex((queued) => !queued.forced);
                this.queue.splice(index === -1 ? this.queue.length : index, 0, entry);
            } else {
                this.queue.push(entry);
            }
        });
    }

    /** Only for tests: forget the queue and the counter. */
    public static reset(): void {
        this.queue = [];
        this.running = 0;
    }

    private static release(): void {
        this.running--;
        this.drain();
    }

    private static drain(): void {
        while (this.running < RetryPolicy.maxConcurrent && this.queue.length) {
            const next = this.queue.shift();
            if (next) {
                next.run();
            }
        }
    }
}

export interface RetryOptions {
    /** The user asked: only then may the attempt be repeated. */
    forced: boolean;
    /** Called before each try, so the caller can show "attempt 2 of 5". */
    onAttempt?: (attempt: number) => void;
    /** Injected by a test; the default really waits. */
    sleep?: (ms: number) => Promise<void>;
    random?: () => number;
}

/**
 * Runs `connect` once, or up to `RetryPolicy.maxAttempts` times when the call was forced,
 * with a jittered pause in between. It does not know what a connection is, which is what
 * makes the policy testable on its own; the caller decides what to do with the state.
 */
export async function withRetries<T>(connect: (attempt: number) => Promise<T>, options: RetryOptions): Promise<{ value: T; attempts: number }> {
    const attempts = options.forced ? RetryPolicy.maxAttempts : 1;
    const sleep = options.sleep || ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        options.onAttempt?.(attempt);
        try {
            const value = await connect(attempt);
            return { value, attempts: attempt };
        } catch (error) {
            lastError = error;
            if (attempt < attempts) {
                await sleep(retryDelay(attempt, options.random));
            }
        }
    }
    throw lastError instanceof Error ? lastError : new Error(messageOf(lastError));
}

/** The one-line form of an error that the tree, the status bar and the log all show. */
export function messageOf(error: unknown): string {
    if (!error) return "unknown error";
    if (typeof error === "string") return error;
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.split("\n")[0];
    return String(error);
}
