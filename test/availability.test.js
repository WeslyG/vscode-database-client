// A laptop that lost the VPN must not turn into a hundred sockets. The rules that keep that
// from happening live in availability.ts: bounded attempts, a jittered pause between them, a
// growing timeout per attempt, a cooldown after a failure and a cap on attempts in flight.
const assert = require("assert");
const path = require("path");
const fs = require("fs");
const { requireTs } = require("./testSetup");

const {
    RetryPolicy,
    retryDelay,
    attemptTimeout,
    cooldownAfterFailure,
    AvailabilityRegistry,
    AttemptLimiter,
    withRetries,
} = requireTs("src/service/connect/availability.ts");

// --- the policy itself
assert.strictEqual(RetryPolicy.maxAttempts, 5, "no more than five tries");
assert.ok(RetryPolicy.maxConcurrent <= 5, "attempts in flight stay few");
assert.ok(RetryPolicy.cooldownMs >= 10000, "a failed connection is left alone for a while");

// --- pauses grow, are capped, and are jittered
const fixed = (value) => () => value;
const low = retryDelay(1, fixed(0));
const high = retryDelay(1, fixed(1));
assert.ok(low < high, "the pause is randomised");
assert.ok(low >= RetryPolicy.baseDelayMs * 0.6, `pause ${low} is not below the band`);
assert.ok(high <= RetryPolicy.baseDelayMs * 1.4, `pause ${high} is not above the band`);
assert.ok(retryDelay(2, fixed(0.5)) > retryDelay(1, fixed(0.5)), "the pause grows with each try");
assert.ok(retryDelay(20, fixed(1)) <= RetryPolicy.maxDelayMs * 1.4, "the pause is capped");
// a hundred connections that failed together must not come back together
const spread = new Set();
for (let i = 0; i < 50; i++) spread.add(retryDelay(3));
assert.ok(spread.size > 10, `jitter produced ${spread.size} distinct pauses out of 50`);

// --- the timeout grows per attempt and is capped
assert.strictEqual(attemptTimeout(1, 5000), 5000, "the first try uses the configured timeout");
assert.ok(attemptTimeout(2, 5000) > attemptTimeout(1, 5000), "the second try waits longer");
assert.ok(attemptTimeout(5, 5000) <= 15000, "no try waits longer than the cap");
assert.strictEqual(attemptTimeout(1, 0), 5000, "a missing timeout falls back to the default");

// --- the cooldown is jittered too
assert.ok(cooldownAfterFailure(fixed(0)) >= RetryPolicy.cooldownMs * 0.8);
assert.ok(cooldownAfterFailure(fixed(1)) <= RetryPolicy.cooldownMs * 1.2);

// --- the registry: connecting -> online, and connecting -> offline with a cooldown
const key = "test@@127.0.0.1:1";
AvailabilityRegistry.clear(key);
assert.strictEqual(AvailabilityRegistry.get(key).state, "idle");
assert.strictEqual(AvailabilityRegistry.isCoolingDown(key), false, "an idle connection is not cooling down");

AvailabilityRegistry.markConnecting(key, 1);
assert.strictEqual(AvailabilityRegistry.get(key).state, "connecting");
AvailabilityRegistry.markOnline(key);
assert.strictEqual(AvailabilityRegistry.get(key).state, "online");
assert.strictEqual(AvailabilityRegistry.isCoolingDown(key), false);

AvailabilityRegistry.markOffline(key, new Error("connect ECONNREFUSED\nmore detail"), 1);
const offline = AvailabilityRegistry.get(key);
assert.strictEqual(offline.state, "offline");
assert.strictEqual(offline.lastError, "connect ECONNREFUSED", "only the first line is kept");
assert.ok(AvailabilityRegistry.isCoolingDown(key), "a failed connection is cooling down");

// a second failure keeps the reason and the state
AvailabilityRegistry.markOffline(key, "timeout", 5);
assert.strictEqual(AvailabilityRegistry.get(key).attempts, 5);
assert.strictEqual(AvailabilityRegistry.get(key).lastError, "timeout");

// a change is announced, so the tree can redraw just that item
let announced = null;
AvailabilityRegistry.onDidChange((changedKey, snapshot) => {
    if (changedKey === key) announced = snapshot;
});
AvailabilityRegistry.markOnline(key);
assert.ok(announced && announced.state === "online", "the listener hears about the change");

// clearing forgets everything, including the cooldown
AvailabilityRegistry.markOffline(key, "gone", 1);
AvailabilityRegistry.clear(key);
assert.strictEqual(AvailabilityRegistry.get(key).state, "idle");

// --- the limiter: never more than maxConcurrent, and a forced task goes first
(async () => {
    AttemptLimiter.reset();
    let running = 0;
    let peak = 0;
    const order = [];
    const task = (name, ms) => () => new Promise((resolve) => {
        running++;
        peak = Math.max(peak, running);
        order.push(name);
        setTimeout(() => {
            running--;
            resolve(name);
        }, ms);
    });

    const background = Array.from({ length: 8 }, (_unused, index) => AttemptLimiter.run(task(`b${index}`, 20), false));
    // queued behind the background work, but the user's click goes ahead of it
    const forced = AttemptLimiter.run(task("forced", 10), true);
    await Promise.all([...background, forced]);
    assert.ok(peak <= RetryPolicy.maxConcurrent, `peak ${peak} exceeded ${RetryPolicy.maxConcurrent}`);
    assert.strictEqual(peak, RetryPolicy.maxConcurrent, "the cap is actually reached");
    assert.strictEqual(order.length, 9, "every task ran");
    assert.strictEqual(order[RetryPolicy.maxConcurrent], "forced", "the click jumps the background queue");

    // a failing task frees its slot
    AttemptLimiter.reset();
    await assert.rejects(AttemptLimiter.run(async () => { throw new Error("nope"); }), /nope/);
    assert.strictEqual(AttemptLimiter.inFlight, 0, "a failure releases the slot");
    await AttemptLimiter.run(async () => "ok");
    assert.strictEqual(AttemptLimiter.inFlight, 0);

    // --- the loop itself: one try in the background, a bounded number when forced
    AttemptLimiter.reset();
    const attemptsSeen = [];
    const fail = async (attempt) => {
        attemptsSeen.push(attempt);
        throw new Error(`refused ${attempt}`);
    };
    const paused = [];
    const fakeSleep = async (ms) => { paused.push(ms); };

    await assert.rejects(withRetries(fail, { forced: false, sleep: fakeSleep }), /refused 1/);
    assert.deepStrictEqual(attemptsSeen, [1], "a background call tries exactly once");
    assert.deepStrictEqual(paused, [], "a background call never pauses");

    attemptsSeen.length = 0;
    await assert.rejects(withRetries(fail, { forced: true, sleep: fakeSleep }), /refused 5/);
    assert.deepStrictEqual(attemptsSeen, [1, 2, 3, 4, 5], "a forced call tries five times and stops");
    assert.strictEqual(paused.length, 4, "there is a pause between tries, not after the last");
    for (const ms of paused) {
        assert.ok(ms >= RetryPolicy.baseDelayMs * 0.6 && ms <= RetryPolicy.maxDelayMs * 1.4, `pause ${ms} is outside the band`);
    }

    // a try that works stops the loop, and says how many it took
    const second = await withRetries(async (attempt) => {
        if (attempt < 3) throw new Error("not yet");
        return "connected";
    }, { forced: true, sleep: fakeSleep });
    assert.deepStrictEqual(second, { value: "connected", attempts: 3 }, "the loop stops on success");

    // --- anything that is dead is red, on every row of that connection
const listView = fs.readFileSync(path.join(__dirname, "..", "src", "provider", "connectionListView.ts"), "utf8");
assert.match(listView, /offline: this\.isDead\(node\)/,
    "every row asks whether its connection is dead");
assert.match(listView, /AvailabilityRegistry\.get\(key\)\.state === "offline"/,
    "a failed attempt marks the connection dead");
assert.match(listView, /ConnectionManager\.peek\(key\)/,
    "a connection that died quietly is caught by its own socket, not only by a failed attempt");
assert.match(listView, /connection\.isAlive\(\) === false/,
    "the socket check is the driver's own isAlive");
assert.match(listView, /offlineBadge: isConnectionContext\(node\.contextValue\)/,
    "only the connection row carries the badge, its children are red without one");
assert.match(listView, /AvailabilityRegistry\.onDidChange\(\(\) => this\.scheduleRepaint\(\)\)/,
    "the list repaints when a connection dies or comes back");
assert.match(listView, /AvailabilityRegistry\.markOffline\(node\.getConnectId\(\), error, 1, 0\)/,
    "a branch that cannot be listed turns its connection red");
assert.match(listView, /AvailabilityRegistry\.markOnline\(node\.getConnectId\(\)\)/,
    "and a branch that answers clears it");

assert.match(listView, /private startDeathWatch\(view: vscode\.WebviewView\)/,
    "the panel watches for connections that die quietly");
assert.match(listView, /setInterval\(tick, 15000\)/, "and looks again every fifteen seconds");
assert.match(listView, /view\.onDidDispose\?\.\(\(\) => \{/, "and stops when the panel is gone");
assert.match(listView, /void this\.pushRoot\(\);/, "a death repaints the rows without re-listing branches");
assert.match(listView, /private async pushChildren\(uid: string, byUser = false\)/,
    "only a branch the user opened may clear the red");
assert.match(listView, /await this\.pushChildren\(uid, true\)/, "expanding a branch is that user action");

const listApp = fs.readFileSync(path.join(__dirname, "..", "src", "vue", "list", "App.vue"), "utf8");
assert.match(listApp, /row--offline/, "the row gets a class to colour it");
assert.match(listApp, /row\.offline && row\.offlineBadge/, "the badge is for the connection row only");
const listCss = fs.readFileSync(path.join(__dirname, "..", "src", "vue", "list", "list.css"), "utf8");
assert.match(listCss, /\.row--offline \{[^}]*background:/, "a dead row is not just red text, it is tinted");
assert.match(listCss, /\.row--offline \{[^}]*box-shadow: inset/, "and carries a red edge");

// --- the file trees say so too, because an idle session is exactly how a connection dies;
// every tree gets that from the one shared runner, so there is one place to keep right
const transportSource = fs.readFileSync(path.join(__dirname, "..", "src", "model", "fileTree", "transport.ts"), "utf8");
assert.match(transportSource, /AvailabilityRegistry\.markOffline\(config\.connectKey/, "a dead session marks the connection red");
assert.match(transportSource, /AvailabilityRegistry\.markOnline\(config\.connectKey\)/, "and a successful retry clears it");
for (const [file, key] of [["ftpFileTreeClient.ts", "FTP"], ["smbFileTreeClient.ts", "SMB"], ["sshFileTreeClient.ts", "SFTP"]]) {
    const client = fs.readFileSync(path.join(__dirname, "..", "src", "model", "fileTree", file), "utf8");
    assert.match(client, /connectKey/, `${key} passes its row key to the runner`);
}

// --- a background call cannot clear the red, only the user can
const manager = fs.readFileSync(path.join(__dirname, "..", "src", "service", "connectionManager.ts"), "utf8");
assert.match(manager, /const wasOffline = AvailabilityRegistry\.get\(key\)\.state === "offline"/,
    "the manager remembers that the connection was red");
assert.match(manager, /if \(forced \|\| !wasOffline\) \{\s*AvailabilityRegistry\.markOnline\(key\)/,
    "a background success leaves the red in place");
assert.match(manager, /if \(forced \|\| !wasOffline\) \{\s*AvailabilityRegistry\.markConnecting\(key, attempt\)/,
    "and does not repaint it as connecting either");

// --- the manager uses all of it, and a background call never retries
    const source = fs.readFileSync(path.join(__dirname, "..", "src", "service", "connectionManager.ts"), "utf8");
    assert.ok(/pending\.get\(key\)/.test(source), "one attempt per connection is shared");
    assert.ok(/withRetries\(/.test(source), "the manager runs the shared retry loop");
    assert.ok(/forced,/.test(source), "the loop is told whether the call was forced");
    assert.ok(/isCoolingDown\(key\)/.test(source), "a cooling-down connection answers from memory");
    assert.ok(/attemptTimeout\(attempt/.test(source), "each attempt gets its own timeout");
    const policy = fs.readFileSync(path.join(__dirname, "..", "src", "service", "connect", "availability.ts"), "utf8");
    assert.ok(/retryDelay\(attempt, options\.random\)/.test(policy), "the pause between tries comes from the policy");
    assert.ok(/AttemptLimiter\.run/.test(source), "attempts are capped");

    console.log("availability: bounded retries, jittered pauses, a cooldown and a cap on attempts");
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
