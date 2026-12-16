import { EventEmitter } from "events";
import { queryCallback } from "./connection";

/**
 * Answer a failed query exactly once.
 *
 * A connector delivers results either to the callback or, when the caller asked for an
 * emitter, through an "error" event. Getting that order wrong crashes the extension host:
 * emitting with no listener throws ERR_UNHANDLED_ERROR, and DuckDB took the process down
 * with it. Four connectors had the guard, four had it half-written, and two had it after
 * the emit.
 */
export function answerError(
    event: EventEmitter | undefined,
    callback: queryCallback | undefined,
    error: unknown,
    whenNobodyListens?: (error: Error) => void,
): void {
    const failure = error instanceof Error ? error : new Error(String(error));
    if (callback) {
        callback(failure);
        return;
    }
    const message = failure.message || String(failure);
    if (!event) {
        whenNobodyListens?.(failure);
        return;
    }
    if (event.listenerCount("error") > 0) {
        event.emit("error", message);
        return;
    }
    // The emitter is handed back to the caller before anyone listens, so a synchronous
    // emit here would reach nobody. Next tick the listener is there, and if it still is
    // not, staying quiet beats throwing ERR_UNHANDLED_ERROR out of a driver callback.
    process.nextTick(() => {
        if (event.listenerCount("error") > 0) {
            event.emit("error", message);
            return;
        }
        whenNobodyListens?.(failure);
    });
}

export class DriverTimeout extends Error {}

/**
 * Bound a driver promise that has no timeout of its own.
 *
 * The message names the step, because "timeout" alone told the user nothing about whether
 * the host was unreachable or the credentials were wrong.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
    const timeout = Number.isFinite(ms) && ms > 0 ? ms : 5000;
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new DriverTimeout(`${what} did not answer within ${timeout} ms.`));
        }, timeout);
        promise.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error) => {
                clearTimeout(timer);
                reject(error);
            },
        );
    });
}
