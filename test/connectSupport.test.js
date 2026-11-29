// One place that decides how a failed query is delivered, and one that bounds a driver
// promise. Both exist because the same five lines were copied into every connector, and
// the copies disagreed: two emitted before answering the callback, which takes the whole
// extension host down with ERR_UNHANDLED_ERROR.
const assert = require("assert");
const { EventEmitter } = require("events");
const { requireTs } = require("./testSetup");

const { answerError, withTimeout } = requireTs("src/service/connect/connectSupport.ts");

// --- a callback gets the error, once
{
    const event = new EventEmitter();
    let emitted = 0;
    event.on("error", () => emitted++);
    const seen = [];
    answerError(event, (error) => seen.push(error), new Error("boom"));
    assert.strictEqual(seen.length, 1);
    assert.strictEqual(seen[0].message, "boom");
    assert.strictEqual(emitted, 0, "the emitter stays quiet when there is a callback");
}

// --- a non-Error becomes an Error, so callers can read .message
{
    const seen = [];
    answerError(undefined, (error) => seen.push(error), "just a string");
    assert.ok(seen[0] instanceof Error);
    assert.strictEqual(seen[0].message, "just a string");
}

// --- no callback: the streaming path gets the message
{
    const event = new EventEmitter();
    const seen = [];
    event.on("error", (message) => seen.push(message));
    answerError(event, undefined, new Error("stream failed"));
    assert.deepStrictEqual(seen, ["stream failed"]);
}

// --- the emitter is handed back before anyone listens, so the emit waits a tick
{
    const event = new EventEmitter();
    const seen = [];
    answerError(event, undefined, new Error("late listener"));
    event.on("error", (message) => seen.push(message));
    assert.deepStrictEqual(seen, [], "nothing is emitted before the listener exists");
    setImmediate(() => {
        assert.deepStrictEqual(seen, ["late listener"], "the error reaches the listener on the next tick");
        runTimeoutChecks();
    });
}

function runTimeoutChecks() {
    // --- a promise that answers is passed through
    withTimeout(Promise.resolve("ok"), 1000, "fast").then((value) => {
        assert.strictEqual(value, "ok");

        // --- a promise that rejects keeps its own error
        return withTimeout(Promise.reject(new Error("driver said no")), 1000, "rejecting").then(
            () => assert.fail("should have rejected"),
            (error) => assert.strictEqual(error.message, "driver said no"),
        );
    }).then(() => {
        // --- a promise that never answers is cut off, and the message names the step
        const started = Date.now();
        return withTimeout(new Promise(() => undefined), 60, "Kafka consumer connect").then(
            () => assert.fail("should have timed out"),
            (error) => {
                assert.match(error.message, /Kafka consumer connect did not answer within 60 ms/);
                assert.ok(Date.now() - started >= 50);
            },
        );
    }).then(() => {
        // --- a nonsense timeout falls back to the default instead of hanging forever
        return withTimeout(Promise.resolve(1), 0, "zero").then((value) => assert.strictEqual(value, 1));
    }).then(() => {
        console.log("connectSupport: one error path, one timeout, both named");
    }).catch((error) => {
        console.error(error);
        process.exit(1);
    });
}
