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
    assert.match(client, /retrying\(\(\) => list\(path\)\)/, "listing retries once");
    for (const operation of ["read", "download", "upload"]) {
        assert.match(client, new RegExp(`retrying\\(\\(\\) => attempt<[^>]+>\\("${operation}"`), `${operation} retries once`);
    }
    assert.match(client, /async function retrying<T>/, "there is a retry helper");
    assert.match(client, /no answer within/, "and it only retries a connection that went silent");
    assert.match(client, /await reconnect\(\);/, "the retry logs in again first");

    // --- the upload action is offered on the connection row, not only inside a folder
    const menu = JSON.parse(fs.readFileSync(path.resolve(root, "src/common/connectionMenu.json"), "utf8"));
    const upload = menu.find((entry) => entry.command === "dbclient.ssh.file.upload");
    assert.ok(upload, "the upload action exists");
    for (const context of ["sshConnection", "ftpConnection", "smbConnection"]) {
        assert.ok(upload.when.includes(context), `upload is offered on ${context}`);
    }
    console.log("ftpKeepalive: the connection stays alive, a silent command fails instead of hanging, upload is reachable");
})();
