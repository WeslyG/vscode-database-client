// kafkajs schedules its pending-request safety timer with `throttledUntil - Date.now()`, and
// throttledUntil starts at -1: node clamps the negative delay to 1 ms and prints
// TimeoutNegativeWarning on the extension host's stderr. The filter must drop that one warning
// and nothing else, because a warning swallowed by mistake is worse than a noisy one.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs } = require("./testSetup");

const { shouldSilenceWarning, silenceKafkaTimeoutWarning } = requireTs("src/service/connect/kafkaWarnings.ts");

const kafkaStack = "TimeoutNegativeWarning: -1 is a negative number.\n    at setTimeout\n    at RequestQueue.scheduleCheckPendingRequests (/app/node_modules/kafkajs/src/network/requestQueue/index.js:317:37)";
const ourStack = "TimeoutNegativeWarning: -5 is a negative number.\n    at withTimeout (/app/src/service/connect/connectSupport.ts:12:9)";

assert.strictEqual(shouldSilenceWarning("TimeoutNegativeWarning", kafkaStack), true, "the kafkajs timer is dropped");
assert.strictEqual(shouldSilenceWarning("TimeoutNegativeWarning", ourStack), false, "our own negative timeout is kept");
assert.strictEqual(shouldSilenceWarning("DeprecationWarning", kafkaStack), false, "another warning from kafkajs is kept");
assert.strictEqual(shouldSilenceWarning(undefined, kafkaStack), false, "a warning without a type is kept");

// installing twice must not stack wrappers on process.emitWarning
silenceKafkaTimeoutWarning();
const afterFirst = process.emitWarning;
silenceKafkaTimeoutWarning();
assert.strictEqual(process.emitWarning, afterFirst, "the filter is installed once");

const seen = [];
const listener = (warning) => seen.push(warning.name);
process.on("warning", listener);

// the warning event is delivered on the next tick, so each check waits for it
const tick = () => new Promise((resolve) => setImmediate(resolve));

(async () => {
    // a warning raised from this file is not kafkajs, so it has to arrive even with the same name
    process.emitWarning("negative number from our own code", "TimeoutNegativeWarning");
    await tick();
    assert.deepStrictEqual(seen, ["TimeoutNegativeWarning"], "a same-named warning from our code still reaches the log");

    process.emitWarning("something else entirely", "CustomCheckWarning");
    await tick();
    assert.deepStrictEqual(seen, ["TimeoutNegativeWarning", "CustomCheckWarning"], "unrelated warnings are untouched");
    process.removeListener("warning", listener);

    // the connector installs it when a Kafka connection is built, and only then
    const source = fs.readFileSync(path.resolve(__dirname, "../src/service/connect/kafkaConnection.ts"), "utf8");
    assert.match(source, /silenceKafkaTimeoutWarning\(\);/, "the Kafka connector installs the filter");
    assert.ok(
        source.indexOf("silenceKafkaTimeoutWarning();") < source.indexOf("this.kafka = kafkaFactory"),
        "it is installed before the client is built, so the connect itself is quiet",
    );

    console.log("kafkaWarnings: only kafkajs' own clamped-timer warning is dropped");
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
