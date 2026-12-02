// The FTP and SFTP adapters are thin, but "thin" is where the signatures live: the vendored
// FTP client shifts its arguments, ssh2 reports a folder only through the long listing, and
// both stream through callbacks. These run the real adapter code against a stand-in transport,
// because the docker host in this session publishes no new ports.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { requireTs } = require("./testSetup");

requireTs("src/provider/treeDataProvider.ts"); // node.ts sits in a module cycle, load it as the extension does

const { createFtpFileTreeClient, FTP_PROFILE } = requireTs("src/model/fileTree/ftpFileTreeClient.ts");
const { createSshFileTreeClient, SSH_PROFILE } = requireTs("src/model/fileTree/sshFileTreeClient.ts");
const { createSmbFileTreeClient, SMB_PROFILE, smbOperations } = requireTs("src/model/fileTree/smbFileTreeClient.ts");
const { SshSessions } = requireTs("src/service/ssh/sshSession.ts");
const { AvailabilityRegistry } = requireTs("src/service/connect/availability.ts");

function tempFile(name, content) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "airdb-ftree-"));
    const file = path.join(dir, name);
    fs.writeFileSync(file, content);
    return file;
}

/** The session surface every file tree's connection has: the runner asks it these questions. */
function fakeSession() {
    return {
        isAlive: () => true,
        markDead: () => undefined,
        onClose: () => () => undefined,
        target: () => "airdb@127.0.0.1:21",
        connect: (callback) => callback(null),
    };
}

function fakeFtp() {
    const calls = [];
    const entries = [
        { name: "docs", type: "d", size: 0 },
        { name: "a.txt", type: "-", size: 12 },
        { name: "link", type: "l", size: 0 },
        { name: "", type: "-", size: 0 }, // a device entry: the parser leaves it unnamed
    ];
    return {
        calls,
        list(p, cb) {
            calls.push(["list", p]);
            cb(null, entries);
        },
        get(p, cb) {
            calls.push(["get", p]);
            const { Readable } = require("stream");
            cb(null, Readable.from([Buffer.from("hello "), Buffer.from("world")]));
        },
        put(local, remote, cb) {
            calls.push(["put", local, remote]);
            if (local && typeof local.pipe === "function") {
                // the real client reads the stream and answers when it ends
                local.on("data", () => undefined);
                local.on("end", () => cb(null));
                local.resume();
                return;
            }
            cb(null);
        },
        mkdir(p, cb) {
            calls.push(["mkdir", p, typeof cb]);
            cb(null);
        },
        rmdir(p, cb) {
            calls.push(["rmdir", p, typeof cb]);
            cb(null);
        },
        delete(p, cb) {
            calls.push(["delete", p]);
            cb(null);
        },
    };
}

async function testFtp() {
    const client = fakeFtp();
    const tree = createFtpFileTreeClient({ ...fakeSession(), getClient: () => client });

    const entries = await tree.list("/");
    assert.deepStrictEqual(
        entries.map((entry) => [entry.name, entry.isDirectory, entry.isLink]),
        [["docs", true, false], ["a.txt", false, false], ["link", false, true]],
        "folders, files and links are told apart, and the nameless device entry is dropped"
    );

    assert.strictEqual((await tree.read("/a.txt")).toString(), "hello world", "a read concatenates the stream");

    const target = tempFile("out.txt", "");
    let reported = 0;
    await tree.download("/a.txt", target, () => { reported += 1; });
    assert.strictEqual(fs.readFileSync(target, "utf8"), "hello world", "a download lands on disk");
    assert.ok(reported >= 1, "and reports progress");

    const source = tempFile("in.txt", "payload");
    let uploaded = 0;
    await tree.upload(source, "/in.txt", (done) => { uploaded = done; });
    const putCall = client.calls.find((call) => call[0] === "put");
    assert.ok(putCall, "an upload goes through put");
    assert.strictEqual(putCall[2], "/in.txt", "to the remote path");
    assert.ok(putCall[1] && typeof putCall[1].pipe === "function", "from a stream, which is what lets the bar move");
    assert.ok(uploaded > 0, "and the upload reports bytes");

    await tree.mkdir("/new");
    await tree.removeFile("/a.txt");
    await tree.removeFolder("/new");
    // the vendored client takes (path, recursive, cb) and shifts a two-argument call, but a
    // three-argument one with a missing callback would hang instead of failing
    assert.deepStrictEqual(client.calls.find((call) => call[0] === "mkdir"), ["mkdir", "/new", "function"], "mkdir gets a callback");
    assert.deepStrictEqual(client.calls.find((call) => call[0] === "rmdir"), ["rmdir", "/new", "function"], "rmdir gets a callback");
    assert.deepStrictEqual(client.calls.find((call) => call[0] === "delete"), ["delete", "/a.txt"]);

    // --- a session that is already dead is re-opened before the request, and the row ends green
    const revived = fakeFtp();
    let logins = 0;
    const deadConnection = {
        ...fakeSession(),
        isAlive: () => logins > 0,
        getClient: () => revived,
        connect: (callback) => { logins += 1; callback(null); },
    };
    const recovering = createFtpFileTreeClient(deadConnection, "ftp-dead-row");
    await recovering.list("/");
    assert.strictEqual(logins, 1, "the dead session was re-opened first");
    assert.strictEqual(AvailabilityRegistry.get("ftp-dead-row").state, "online", "and the row is green after the work went through");

    // a failed listing is an error the tree draws, not a silent empty folder
    const broken = createFtpFileTreeClient({ ...fakeSession(), getClient: () => ({ list: (_p, cb) => cb(new Error("530 Login incorrect")) }) });
    await assert.rejects(() => broken.list("/"), /530 Login incorrect/, "the server's reason comes through");
}

function fakeSftp() {
    const calls = [];
    return {
        calls,
        readdir(p, cb) {
            calls.push(["readdir", p]);
            cb(null, [
                { filename: "home", longname: "drwxr-xr-x 2 u g 4096 Jan 1 00:00 home", attrs: { size: 4096, mtime: 1700000000 } },
                { filename: "notes.txt", longname: "-rw-r--r-- 1 u g 42 Jan 1 00:00 notes.txt", attrs: { size: 42, mtime: 1700000000 } },
                { filename: "current", longname: "lrwxrwxrwx 1 u g 7 Jan 1 00:00 current -> notes.txt", attrs: { size: 7 } },
            ]);
        },
        readFile(p, cb) {
            calls.push(["readFile", p]);
            cb(null, Buffer.from("ssh content"));
        },
        fastGet(remote, local, options, cb) {
            calls.push(["fastGet", remote, local, typeof options.step]);
            fs.writeFileSync(local, "downloaded");
            options.step(10, 10, 10);
            cb(null);
        },
        fastPut(local, remote, options, cb) {
            calls.push(["fastPut", local, remote, typeof options.step]);
            options.step(4, 4, 4);
            cb(null);
        },
        mkdir(p, cb) {
            calls.push(["mkdir", p]);
            cb(null);
        },
        unlink(p, cb) {
            calls.push(["unlink", p]);
            cb(null);
        },
        rmdir(p, cb) {
            calls.push(["rmdir", p]);
            cb(null);
        },
    };
}

async function testSsh() {
    const sftp = fakeSftp();
    const original = SshSessions.getSftp;
    const originalConnected = SshSessions.isConnected;
    SshSessions.getSftp = async () => sftp;
    SshSessions.isConnected = () => true;

    try {
        const tree = createSshFileTreeClient({ host: "example", port: 22, username: "u" });

        const entries = await tree.list("/home");
        assert.deepStrictEqual(
            entries.map((entry) => [entry.name, entry.isDirectory, entry.isLink, entry.size]),
            [["home", true, false, 4096], ["notes.txt", false, false, 42], ["current", false, true, 7]],
            "the long listing decides folder and link, and mtime becomes a date"
        );
        assert.ok(entries[0].mtime instanceof Date, "the date is parsed from the epoch seconds");

        assert.strictEqual((await tree.read("/home/notes.txt")).toString(), "ssh content");

        const target = tempFile("ssh-out.txt", "");
        let progress = 0;
        await tree.download("/home/notes.txt", target, () => { progress += 1; });
        assert.strictEqual(fs.readFileSync(target, "utf8"), "downloaded", "fastGet wrote the file");
        assert.strictEqual(progress, 1, "and the step callback reported it");
        assert.deepStrictEqual(sftp.calls.find((call) => call[0] === "fastGet").slice(0, 3), ["fastGet", "/home/notes.txt", target]);

        const source = tempFile("ssh-in.txt", "payload");
        await tree.upload(source, "/home/in.txt");
        assert.deepStrictEqual(sftp.calls.find((call) => call[0] === "fastPut").slice(0, 3), ["fastPut", source, "/home/in.txt"]);

        await tree.mkdir("/home/new");
        await tree.removeFile("/home/notes.txt");
        await tree.removeFolder("/home/new");
        assert.deepStrictEqual(sftp.calls.filter((call) => ["mkdir", "unlink", "rmdir"].includes(call[0])),
            [["mkdir", "/home/new"], ["unlink", "/home/notes.txt"], ["rmdir", "/home/new"]],
            "a file is unlinked and a folder removed, each with its own call");
    } finally {
        SshSessions.getSftp = original;
        SshSessions.isConnected = originalConnected;
    }
}


/**
 * The SMB client, against a stand-in: the library answers through callbacks, opens a write
 * stream with flags, and this share refuses to overwrite - which is the case the client has a
 * fallback for. The raw SMB2 delete cannot be answered by a fake, so it is stubbed through the
 * client's own seam.
 */
function fakeSmb() {
    const calls = [];
    const denied = () => Object.assign(new Error("STATUS_ACCESS_DENIED (0xC0000022) : {Access Denied}"), { code: "STATUS_ACCESS_DENIED" });
    let writes = 0;
    return {
        calls,
        set overwriteRefused(value) { this.refusesOverwrite = value; },
        refusesOverwrite: false,
        socket: { destroyed: false, writable: true, once: () => undefined },
        readdir(path, _options, cb) {
            calls.push(["readdir", path]);
            cb(null, [
                { name: "docs", size: 0, isDirectory: () => true },
                { name: "a.txt", size: 12, isDirectory: () => false },
            ]);
        },
        readFile(path, cb) {
            calls.push(["readFile", path]);
            cb(null, Buffer.from("smb content"));
        },
        createReadStream(path, _options, cb) {
            calls.push(["createReadStream", path]);
            const { Readable } = require("stream");
            cb(null, Readable.from([Buffer.from("smb "), Buffer.from("download")]));
        },
        createWriteStream(path, options, cb) {
            calls.push(["createWriteStream", path, options.flags]);
            writes += 1;
            if (this.refusesOverwrite && writes === 1) {
                cb(denied());
                return;
            }
            const { Writable } = require("stream");
            const stream = new Writable({ write(_chunk, _encoding, done) { done(); } });
            process.nextTick(() => cb(null, stream));
        },
        stat(path, cb) {
            calls.push(["stat", path]);
            cb(null, { size: 12 });
        },
        mkdir(path, cb) {
            calls.push(["mkdir", path]);
            cb(null);
        },
        rmdir(path, cb) {
            calls.push(["rmdir", path]);
            cb(null);
        },
    };
}

async function testSmb() {
    const client = fakeSmb();
    const session = { ...fakeSession(), target: () => "airdb@127.0.0.1:445" };
    const tree = createSmbFileTreeClient({ ...session, getClient: () => client }, "smb-test-row");

    const entries = await tree.list("");
    assert.deepStrictEqual(
        entries.map((entry) => [entry.name, entry.isDirectory, entry.size]),
        [["docs", true, 0], ["a.txt", false, 12]],
        "a folder is told apart by isDirectory(), and the size is kept",
    );

    assert.strictEqual((await tree.read("a.txt")).toString(), "smb content", "a read returns the bytes");

    const target = tempFile("smb-out.txt", "");
    let progress = 0;
    await tree.download("a.txt", target, () => { progress += 1; });
    assert.strictEqual(fs.readFileSync(target, "utf8"), "smb download", "a download lands on disk");
    assert.ok(progress >= 1, "and reports bytes");
    assert.deepStrictEqual(client.calls.find((call) => call[0] === "stat"), ["stat", "a.txt"], "the total comes from stat, not from listing the folder");

    const source = tempFile("smb-in.txt", "payload");
    let uploaded = 0;
    await tree.upload(source, "a.txt", (transferred) => { uploaded = transferred; });
    assert.deepStrictEqual(client.calls.find((call) => call[0] === "createWriteStream"), ["createWriteStream", "a.txt", "w"], "the file is written in place, with truncate");
    assert.ok(uploaded > 0, "and the upload reports bytes");

    await tree.mkdir("new");
    await tree.removeFolder("new");
    assert.deepStrictEqual(client.calls.find((call) => call[0] === "mkdir"), ["mkdir", "new"]);
    assert.deepStrictEqual(client.calls.find((call) => call[0] === "rmdir"), ["rmdir", "new"]);

    // --- a share that refuses to overwrite: the old file is removed and the write repeated
    const refusing = fakeSmb();
    refusing.overwriteRefused = true;
    const removed = [];
    const originalRemove = smbOperations.remove;
    smbOperations.remove = async (_client, path) => { removed.push(path); };
    try {
        const overwriting = createSmbFileTreeClient({ ...session, getClient: () => refusing }, "smb-test-row");
        await overwriting.upload(source, "a.txt");
        assert.deepStrictEqual(removed, ["a.txt"], "the file that was there is removed first");
        assert.strictEqual(refusing.calls.filter((call) => call[0] === "createWriteStream").length, 2, "and the write is repeated");

        // a delete that finds nothing is not the reason the write failed
        smbOperations.remove = async () => { throw new Error("STATUS_OBJECT_NAME_NOT_FOUND (0xC0000034) : not found"); };
        const second = fakeSmb();
        second.overwriteRefused = true;
        const again = createSmbFileTreeClient({ ...session, getClient: () => second }, "smb-test-row");
        await again.upload(source, "a.txt");
        assert.strictEqual(second.calls.filter((call) => call[0] === "createWriteStream").length, 2, "a missing old file is fine too");

        // --- and a failure names the path, with the share's own code
        smbOperations.remove = async () => { throw Object.assign(new Error("STATUS_ACCESS_DENIED (0xC0000022) : denied"), { code: "STATUS_ACCESS_DENIED" }); };
        const brokenTree = createSmbFileTreeClient({ ...session, getClient: () => fakeSmb() }, "smb-test-row");
        await assert.rejects(() => brokenTree.removeFile("dir/a.txt"), /dir\/a\.txt: STATUS_ACCESS_DENIED \(0xC0000022\) : denied$/, "the target is in the message");
    } finally {
        smbOperations.remove = originalRemove;
    }

    // --- a session that is already dead is re-opened before the request, and the row ends green
    const deadClient = fakeSmb();
    let logins = 0;
    const deadSession = {
        isAlive: () => logins > 0,
        markDead: () => undefined,
        onClose: () => () => undefined,
        target: () => "airdb@127.0.0.1:445",
        getClient: () => deadClient,
        connect: (callback) => { logins += 1; callback(null); },
    };
    const recovering = createSmbFileTreeClient(deadSession, "smb-dead-row");
    await recovering.list("");
    assert.strictEqual(logins, 1, "the dead session was re-opened first");
    assert.strictEqual(AvailabilityRegistry.get("smb-dead-row").state, "online", "and the row is green after the work went through");
}

async function main() {
    await testFtp();
    await testSmb();
    await testSsh();
    assert.strictEqual(FTP_PROFILE.rootPath, "/");
    assert.strictEqual(SSH_PROFILE.rootPath, "/");
    assert.strictEqual(SMB_PROFILE.rootPath, "");
    console.log("fileTreeClients: the FTP, SMB and SFTP transports honour their own signatures");
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
