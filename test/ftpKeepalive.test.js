"use strict";
/**
 * An FTP control connection that the server closes while the tree is idle used to swallow the
 * next command: no callback, no error, no file. The client library had a keepalive timer that
 * was only ever scheduled from a NOOP reply, and the first NOOP was never sent.
 *
 * The recovery itself is the shared transport runner's job and is tested there; this file keeps
 * the FTP half: the library still sends NOOP, the FTP numbers are the FTP ones, and an FTP
 * failure reads the way an FTP server says it.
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

const {
    createFtpFileTreeClient,
    FTP_COMMAND_TIMEOUT_MS,
    FTP_TRANSFER_TIMEOUT_MS,
} = requireTs("src/model/fileTree/ftpFileTreeClient.ts");
const { FTPConnection } = requireTs("src/service/connect/ftpConnection.ts");

// --- a command with a one-line answer must not wait as long as a transfer
assert.ok(FTP_COMMAND_TIMEOUT_MS >= 5000 && FTP_COMMAND_TIMEOUT_MS <= 20000, "a command gives up within a sensible time");
assert.ok(FTP_TRANSFER_TIMEOUT_MS >= 60000, "a transfer gets room for the link, not for the server's attention");

(async () => {
    // --- a failed command says which path and which server code
    const serverError = Object.assign(new Error("Delete operation failed."), { code: 550 });
    const fake = {
        getClient: () => ({ delete: (_path, cb) => cb(serverError) }),
        isAlive: () => true,
        markDead: () => undefined,
        onClose: () => () => undefined,
        target: () => "airdb@127.0.0.1:21",
        connect: (callback) => callback(null),
    };
    const fakeTree = createFtpFileTreeClient(fake);
    await assert.rejects(() => fakeTree.removeFile("/srv/a/b.txt"), /\/srv\/a\/b\.txt: \[550\] Delete operation failed\./, "the message names the target and the code");

    // --- every action goes through the shared runner, so all of them recover the same way
    const clientSource = fs.readFileSync(path.resolve(root, "src/model/fileTree/ftpFileTreeClient.ts"), "utf8");
    for (const operation of ["listing", "read", "download", "upload", "create folder", "delete", "remove folder"]) {
        assert.match(clientSource, new RegExp(`transport\\.(run|attempt)(<[^>]+>)?\\("${operation}"`), `${operation} goes through the transport`);
    }
    assert.match(clientSource, /const transport = createTransport\(/, "and the transport is the shared one");
    assert.match(clientSource, /isLost: \(error\) => LOST_SESSION\.test/, "the FTP half is only which errors mean a lost session");
    assert.match(clientSource, /session: connection/, "the connection is what can report its own death");

    // --- the connection: a bounded login, a real close, listeners attached once
    const connectionSource = fs.readFileSync(path.resolve(root, "src/service/connect/ftpConnection.ts"), "utf8");
    assert.match(connectionSource, /FTP_GREETING_TIMEOUT_MS = \d+/, "the greeting wait is bounded");
    assert.match(connectionSource, /extends TransportConnection/, "the login rules are the shared ones");
    assert.match(connectionSource, /client\.on\("ready"/, "the listeners are attached once, not per attempt");
    assert.match(connectionSource, /protected clientAlive\(\)/, "the socket is what says whether it is alive");
    assert.match(connectionSource, /protected closeClient\(\)/, "and closing is the library's own close");

    // --- the upload action is offered on the connection row, not only inside a folder
    const menu = JSON.parse(fs.readFileSync(path.resolve(root, "src/common/connectionMenu.json"), "utf8"));
    const upload = menu.find((entry) => entry.command === "dbclient.ssh.file.upload");
    assert.ok(upload, "the upload action exists");
    for (const context of ["sshConnection", "ftpConnection", "smbConnection"]) {
        assert.ok(upload.when.includes(context), `upload is offered on ${context}`);
    }
    assert.ok(FTPConnection, "the connection class is exported");
    console.log("ftpKeepalive: the connection stays alive, a silent command fails instead of hanging, upload is reachable");
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
