/**
 * kafkajs 2.2.4 keeps a safety timer that re-checks its pending request queue. It computes the
 * delay as `throttledUntil - Date.now()`, and `throttledUntil` starts at -1: with nothing
 * pending and no throttle in place the delay is a large negative number, node clamps it to 1 ms
 * and prints
 *
 *     TimeoutNegativeWarning: -1796022086862 is a negative number.
 *
 * on the extension host's stderr, where it reads like a defect in this extension. The timer is
 * a no-op - nothing is queued when it fires - and 2.2.4 is the newest release, so there is
 * nothing to upgrade to. It is dropped here, and only it: the warning has to be named
 * TimeoutNegativeWarning *and* be raised from inside kafkajs. Everything else, including a
 * negative timeout raised by our own code, still reaches the log - and the timeouts we hand to
 * kafkajs are clamped in createKafkaConfig, so a bad value from the form cannot hide here.
 */

/** True for the one warning kafkajs raises about its own clamped timer. */
export function shouldSilenceWarning(type: string | undefined, stack: string): boolean {
    return type === "TimeoutNegativeWarning" && stack.includes("kafkajs");
}

let installed = false;

/**
 * Installs the filter once. Called when a Kafka connection is built, so a profile that never
 * opens Kafka is not touched at all.
 */
export function silenceKafkaTimeoutWarning(): void {
    if (installed) {
        return;
    }
    installed = true;
    const original = process.emitWarning;
    process.emitWarning = function patchedEmitWarning(this: NodeJS.Process, ...args: unknown[]): void {
        const first = args[0] as { name?: string } | string | undefined;
        const type = typeof args[1] === "string" ? args[1] : typeof first === "object" && first ? first.name : undefined;
        // the stack is taken here, inside the wrapper: node calls emitWarning with a plain
        // string, so the caller's frames are only visible on this stack
        if (shouldSilenceWarning(type, String(new Error().stack))) {
            return;
        }
        (original as (...rest: unknown[]) => void).apply(this, args);
    } as typeof process.emitWarning;
}
