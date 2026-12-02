"use strict";
/**
 * An FTP control connection that the server closes while the tree is idle used to swallow the
 * next command: no callback, no error, no file. The client library had a keepalive timer that
 * was only ever scheduled from a NOOP reply, and the first NOOP was never sent.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, root } = require("./testSetup.js");

// --- the library actually starts the keepalive
const library = fs.readFileSync(path.resolve(root, "src/model/ftp/lib/connection.js"), "utf8");
const onconnect = library.slice(library.indexOf("function onconnect()"), library.indexOf("function onconnect()") + 900);
assert.match(onconnect, /self\._keepalive = setTimeout\(donoop, self\.options\.aliveTimeout\)/, "the keepalive starts with the connection");
assert.match(library, /function donoop\(\)/, "and it sends a NOOP");
assert.match(library, /bytesNOOP/, "the NOOP command exists");

// --- every command that talks to the server gives up instead of waiting forever
const { attempt, FTP_OPERATION_TIMEOUT_MS } = requireTs("src/model/fileTree/ftpFileTreeClient.ts");
assert.ok(FTP_OPERATION_TIMEOUT_MS >= 5000, "the timeout is long enough for a real transfer");

(async () => {
    const started = Date.now();
    await assert.rejects(
        () => attempt("listing", () => { /* the server never answers */ }, 60),
        /no answer within/,
        "a command nobody answers rejects",
    );
    assert.ok(Date.now() - started < 2000, "and it rejects promptly, not after the whole timeout");

    // a command that answers is untouched
    assert.deepStrictEqual(await attempt("listing", (done) => done(null, ["a"]), 60), ["a"]);

    // an error from the server is passed through, not turned into a timeout
    await assert.rejects(() => attempt("listing", (done) => done(new Error("550 no such directory")), 60), /550/);

    // --- and the file tree routes the operations that are safe to repeat through a retry
    const client = fs.readFileSync(path.resolve(root, "src/model/fileTree/ftpFileTreeClient.ts"), "utf8");
    assert.match(client, /retrying\("listing", \(\) => list\(path\)\)/, "listing retries once");
    for (const operation of ["read", "download", "upload"]) {
        assert.match(client, new RegExp(`retrying\\("${operation}", \\(\\) => attempt<[^>]+>\\("${operation}"`), `${operation} retries once`);
    }
    for (const operation of ["create folder", "delete", "remove folder"]) {
        assert.match(client, new RegExp(`retrying\\("${operation}", \\(\\) => attempt<void>\\("${operation}"`), `${operation} recovers the same way`);
    }
    assert.match(client, /async function retrying<T>/, "there is a retry helper");
    assert.match(client, /no answer within/, "and it only retries a connection that went silent");
    assert.match(client, /await reconnect\(\);/, "the retry logs in again first");
    // the stuck command has to leave the library's queue, or the next click freezes again
    assert.match(client, /connection\.markDead\?\.\(\)/, "the dead socket is dropped before the retry");
    assert.match(client, /AvailabilityRegistry\.markOnline\(connectKey\)/, "and the row goes green once it works");
    // a command with a one-line answer must not wait as long as a transfer
    const commandTimeout = Number(/FTP_COMMAND_TIMEOUT_MS = (\d+)/.exec(client)?.[1]);
    const transferTimeout = Number(/FTP_TRANSFER_TIMEOUT_MS = ([^;]+);/.exec(client)?.[1].replace(/[^\d*]/g, "").replace("**", "e"));
    assert.ok(commandTimeout >= 5000 && commandTimeout <= 20000, "a command gives up within a sensible time");
    // errors name the path and the server code, not just "Delete operation failed."
    assert.match(client, /function targeted\(target: string, error: unknown\): Error/, "failures carry their target");
    assert.match(client, /\[\$\{code\}\]/, "and the server's code");

    // --- a socket that dies mid-command wakes it at once, instead of leaving it for the timeout
    const listeners = new Set();
    const waking = {
        onClose(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };
    const pending = attempt("download", () => { /* the server never answers */ }, 5000, waking);
    setTimeout(() => listeners.forEach((listener) => listener()), 10);
    const startedAt = Date.now();
    await assert.rejects(() => pending, /server closed the connection/, "a dropped socket ends the command");
    assert.ok(Date.now() - startedAt < 1000, "immediately, not after the timeout");
    assert.strictEqual(listeners.size, 0, "and the listener is released");

    // --- a failed command says which path and which server code
    const { createFtpFileTreeClient } = requireTs("src/model/fileTree/ftpFileTreeClient.ts");
    const serverError = Object.assign(new Error("Delete operation failed."), { code: 550 });
    const fake = {
        getClient: () => ({ delete: (_path, cb) => cb(serverError) }),
        isAlive: () => true,
    };
    const fakeTree = createFtpFileTreeClient(fake);
    await assert.rejects(() => fakeTree.removeFile("/srv/a/b.txt"), /\/srv\/a\/b\.txt: \[550\] Delete operation failed\./, "the message names the target and the code");

    // --- a login that is accepted but never greeted gives up, and closing drops the socket
    const connectionSource = fs.readFileSync(path.resolve(root, "src/service/connect/ftpConnection.ts"), "utf8");
    assert.match(connectionSource, /FTP_GREETING_TIMEOUT_MS = \d+/, "the greeting wait is bounded");
    assert.match(connectionSource, /Math\.max\(FTP_GREETING_TIMEOUT_MS/, "and it is what the watchdog uses");
    assert.match(connectionSource, /public markDead\(\)/, "a dead session can be declared dead");
    assert.match(connectionSource, /client\.destroy\(\)/, "closing really drops the socket");
    assert.match(connectionSource, /public onClose\(listener/, "and a command can wait for the close");
    assert.match(connectionSource, /client\.on\("ready"/, "the listeners are attached once, not per attempt");

    // --- the upload action is offered on the connection row, not only inside a folder
    const menu = JSON.parse(fs.readFileSync(path.resolve(root, "src/common/connectionMenu.json"), "utf8"));
    const upload = menu.find((entry) => entry.command === "dbclient.ssh.file.upload");
    assert.ok(upload, "the upload action exists");
    for (const context of ["sshConnection", "ftpConnection", "smbConnection"]) {
        assert.ok(upload.when.includes(context), `upload is offered on ${context}`);
    }
    console.log("ftpKeepalive: the connection stays alive, a silent command fails instead of hanging, upload is reachable");
})();
