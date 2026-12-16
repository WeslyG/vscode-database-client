// The shared transport runner: three file trees behave the same way when a server goes quiet,
// and the rules for that are in one place. These tests use a fake session, so they exercise the
// runner the way a real server would - silence, a socket closing, a dead session at hand-out -
// without a network.
const assert = require("assert");
const { requireTs, vscodeStub } = require("./testSetup");

const channel = { lines: [], appendLine(line) { this.lines.push(line); }, show() {}, dispose() {} };
vscodeStub.window.createOutputChannel = () => channel;
vscodeStub.workspace.getConfiguration = () => ({ get: (key, fallback) => (key === "logLevel" ? "debug" : fallback), update: async () => undefined });
const { Global } = requireTs("src/common/global.ts");
Global.context = { globalState: { get: () => undefined, update: async () => undefined }, workspaceState: { get: () => undefined, update: async () => undefined }, extensionUri: { fsPath: "/tmp" }, subscriptions: [], globalStorageUri: { fsPath: "/tmp/x" } };

const { createTransport, localFileSize, describeFailure } = requireTs("src/model/fileTree/transport.ts");
const { AvailabilityRegistry } = requireTs("src/service/connect/availability.ts");
const { TransportConnection } = requireTs("src/service/connect/transportConnection.ts");

const text = () => channel.lines.join("\n");

/** A session a test can kill and wake, standing in for a socket. */
function fakeSession(alive = true) {
    const listeners = new Set();
    return {
        alive,
        markedDead: 0,
        isAlive() { return this.alive; },
        markDead() { this.markedDead += 1; this.alive = false; },
        onClose(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        close() { this.alive = false; for (const listener of [...listeners]) { listener(); } },
        get waiting() { return listeners.size; },
    };
}

/** A runner over a fake session, with a reconnect counter. */
function runner(overrides = {}) {
    const session = overrides.session === undefined ? fakeSession() : overrides.session;
    const calls = { reconnect: 0 };
    const transport = createTransport({
        name: "test",
        session,
        connectKey: overrides.connectKey,
        commandTimeoutMs: 60,
        transferTimeoutMs: 120,
        reconnect: async () => { calls.reconnect += 1; if (session) { session.alive = true; } },
        isLost: (error) => /no answer within|closed the session/i.test(String(error && error.message)),
        ...overrides.config,
    });
    return { transport, session, calls };
}

(async () => {
    // --- a request nobody answers rejects instead of hanging, and says how long it waited
    {
        const { transport } = runner();
        const started = Date.now();
        await assert.rejects(() => transport.attempt("listing", "/srv", () => {}), /no answer within 0 s|no answer within/, "silence is an error");
        assert.ok(Date.now() - started < 2000, "and it does not wait longer than the bound");
    }

    // --- the socket closing wakes the request at once, and the listener is released
    {
        const { transport, session } = runner();
        const pending = transport.attempt("download", "/srv/a.bin", () => {});
        setTimeout(() => session.close(), 10);
        const started = Date.now();
        await assert.rejects(() => pending, /closed the session/, "a dropped session ends the request");
        assert.ok(Date.now() - started < 1000, "promptly, not at the timeout");
        assert.strictEqual(session.waiting, 0, "and nothing is left listening");
    }

    // --- a failure names its target, and does not repeat a code the server already printed
    {
        const { transport } = runner();
        await assert.rejects(
            () => transport.attempt("delete", "/srv/a.txt", (done) => done(Object.assign(new Error("STATUS_OBJECT_NAME_NOT_FOUND : not found"), { code: "STATUS_OBJECT_NAME_NOT_FOUND" }))),
            (error) => error.message === "/srv/a.txt: STATUS_OBJECT_NAME_NOT_FOUND : not found",
            "the target goes first and the code is not printed twice",
        );
        const withCode = describeFailure("/srv/b.txt", Object.assign(new Error("Delete operation failed."), { code: 550 }));
        assert.strictEqual(withCode.message, "/srv/b.txt: [550] Delete operation failed.", "a code the message does not carry goes in front of it");
    }

    // --- a lost session is dropped, re-logged, and the request runs again
    {
        const { transport, session, calls } = runner();
        let attempts = 0;
        const value = await transport.run("listing", "/srv", (done) => {
            attempts += 1;
            if (attempts === 1) {
                done(new Error("test listing got no answer within 20 s: the server may have closed the session."));
                return;
            }
            done(null, ["a"]);
        });
        assert.deepStrictEqual(value, ["a"], "the retry's answer is the answer");
        assert.strictEqual(attempts, 2, "the request ran exactly twice");
        assert.strictEqual(calls.reconnect, 1, "after one fresh login");
        assert.strictEqual(session.markedDead, 1, "and the dead session was dropped first");
        assert.match(text(), /test listing: \/srv: test listing got no answer within 20 s/, "the recovery is in the log with the target");
        assert.match(text(), /logged in again, repeating the request/);
    }

    // --- retiring the owner while reconnecting forbids replay and stale status updates
    {
        const started = Promise.withResolvers(), finish = Promise.withResolvers();
        let retired = false, attempts = 0;
        const { transport } = runner({ connectKey: "retired", config: {
            ensureCurrent() { if (retired) throw new Error("retired"); },
            reconnect() { started.resolve(); return finish.promise; },
        } });
        const request = transport.run("listing", "/srv", done => {
            attempts++;
            done(new Error("server closed the session"));
        });
        await started.promise;
        retired = true;
        finish.resolve();
        await assert.rejects(request, /retired/);
        assert.strictEqual(attempts, 1);
        assert.strictEqual(AvailabilityRegistry.get("retired").state, "idle");
    }

    // --- an error that is not about the session is not retried
    {
        const { transport, calls } = runner();
        let attempts = 0;
        await assert.rejects(() => transport.run("delete", "/srv/a.txt", (done) => {
            attempts += 1;
            done(new Error("550 Delete operation failed."));
        }), /550 Delete operation failed/);
        assert.strictEqual(attempts, 1, "a wrong path is not worth a re-login");
        assert.strictEqual(calls.reconnect, 0, "so no login happens");
    }

    // --- a session already known to be dead is replaced before anything is attempted
    {
        const session = fakeSession(false);
        const { transport, calls } = runner({ session, connectKey: "conn-1" });
        let attempts = 0;
        await transport.run("listing", "/srv", (done) => { attempts += 1; done(null, []); });
        assert.strictEqual(calls.reconnect, 1, "the login happens first");
        assert.strictEqual(attempts, 1, "the request runs once, on the new session");
        assert.strictEqual(AvailabilityRegistry.get("conn-1").state, "online", "and the row ends up green");
    }

    // --- a row whose session died goes red, then green once the work gets through
    {
        const session = fakeSession();
        const { transport } = runner({ session, connectKey: "conn-2" });
        AvailabilityRegistry.markOnline("conn-2");
        let attempts = 0;
        const value = await transport.run("upload", "/srv/a.bin", (done) => {
            attempts += 1;
            if (attempts === 1) {
                done(new Error("test upload got no answer within 600 s: the server may have closed the session."));
                return;
            }
            done(null, "written");
        });
        assert.strictEqual(value, "written");
        assert.strictEqual(AvailabilityRegistry.get("conn-2").state, "online", "a successful retry clears the red");
        assert.match(text(), /test upload: logged in again/);
    }

    // --- the runner's own numbers are the ones the clients pass on
    {
        const { transport } = runner();
        assert.strictEqual(transport.commandTimeoutMs, 60);
        assert.strictEqual(transport.transferTimeoutMs, 120);
        assert.strictEqual(transport.name, "test");
    }

    // --- the size of a local file, for a progress bar
    {
        const fs = require("fs");
        const os = require("os");
        const path = require("path");
        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "airdb-transport-")), "a.bin");
        fs.writeFileSync(file, Buffer.alloc(1234));
        assert.strictEqual(await localFileSize(file), 1234);
        assert.strictEqual(await localFileSize(path.join(path.dirname(file), "missing.bin")), 0, "a missing file has no size, not an exception");
    }

    // --- the shared connection base: one login at a time, bounded, and a dead socket wakes waiters
    {
        class FakeConnection extends TransportConnection {
            constructor() { super("Fake", 60); this.logins = 0; this.hung = true; this.socketAlive = true; }
            target() { return "fake@host:1"; }
            describeLogin() { return { host: "host" }; }
            login(report) { this.logins += 1; this.report = report; if (!this.hung) { report(null); } }
            clientAlive() { return this.socketAlive; }
            destroyClient() { this.socketAlive = false; }
            closeClient() { this.socketAlive = false; }
        }

        const connection = new FakeConnection();
        const started = Date.now();
        await assert.rejects(() => new Promise((resolve, reject) => connection.connect((error) => (error ? reject(error) : resolve()))),
            /did not finish the login within/, "a login that never finishes is reported");
        assert.ok(Date.now() - started < 2000, "promptly");
        assert.strictEqual(connection.isAlive(), false, "and the connection is not alive afterwards");

        const fast = new FakeConnection();
        fast.hung = false;
        await new Promise((resolve, reject) => fast.connect((error) => (error ? reject(error) : resolve())));
        assert.strictEqual(fast.isAlive(), true, "a login that finishes makes it alive");
        assert.match(text(), /fake connect fake@host:1/, "and it is logged with its target");

        // a second connect on a live connection is free: it does not log in again
        const logins = fast.logins;
        await new Promise((resolve, reject) => fast.connect((error) => (error ? reject(error) : resolve())));
        assert.strictEqual(fast.logins, logins, "a live connection is not re-opened");

        // the socket going away is seen by the connection and wakes a waiting request
        let woken = 0;
        const stop = fast.onClose(() => { woken += 1; });
        fast.socketAlive = false;
        assert.strictEqual(fast.isAlive(), false, "a dead socket is not alive");
        fast.markDead();
        assert.strictEqual(woken, 1, "and it wakes the requests waiting on it");
        stop();
        fast.markDead();
        assert.strictEqual(woken, 1, "a second close is not reported twice");
    }

    console.log("transport: silence is an error, a dead session is re-logged, and one place does it for every tree");
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
