// SMB is a file tree, not a database: it has no SQL, and the interesting parts are the paths
// the client is given, the MD4 that NTLM needs and node no longer provides, and the fact that
// a share is addressed as a UNC path with the share name in the "database" field.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs } = require("./testSetup");

const {
    sharePathOf,
    normalizeSmbPath,
    joinSmbPath,
    createSmbOptions,
    installMd4Fallback,
} = requireTs("src/service/connect/smbConnection.ts");
const { fileIconFor } = requireTs("src/model/fileIcon.ts");

const root = path.resolve(__dirname, "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

// --- the share is a UNC path, and the share name comes from the database field
assert.strictEqual(sharePathOf({ host: "fileserver", port: 445, user: "u", database: "share" }), "\\\\fileserver\\share");
assert.strictEqual(sharePathOf({ host: "fileserver", port: 445, user: "u", database: "\\share\\" }), "\\\\fileserver\\share", "slashes are trimmed");
assert.strictEqual(sharePathOf({ host: "fileserver", port: 445, user: "u" }), "\\\\fileserver\\", "no share is an empty one");

// --- paths inside the share carry no leading separator: "" is the root
assert.strictEqual(normalizeSmbPath(""), "");
assert.strictEqual(normalizeSmbPath("/"), "");
assert.strictEqual(normalizeSmbPath("/dir/file"), "dir/file");
assert.strictEqual(normalizeSmbPath("dir\\sub\\file"), "dir/sub/file");
assert.strictEqual(normalizeSmbPath("dir//file/"), "dir/file");
assert.strictEqual(joinSmbPath("", "file"), "file");
assert.strictEqual(joinSmbPath("dir", "file"), "dir/file");
assert.strictEqual(joinSmbPath("dir", "/file"), "dir/file", "a leading slash does not double the folder");
assert.strictEqual(joinSmbPath("", ""), "", "the root stays the root");

// --- the client options: port 445 by default, WORKGROUP when no domain is set
const options = createSmbOptions({ host: "h", port: 0, user: "u", password: "p", database: "s" });
assert.strictEqual(options.share, "\\\\h\\s");
assert.strictEqual(options.port, 445, "a missing port means 445");
assert.strictEqual(options.domain, "WORKGROUP");
assert.strictEqual(options.autoCloseTimeout, 0, "the session stays open between tree clicks");
assert.strictEqual(createSmbOptions({ host: "h", port: 1445, user: "u", database: "s", domain: "CORP" }).port, 1445);

// --- NTLM needs MD4, and OpenSSL 3 dropped it from the default provider
installMd4Fallback();
const md4 = require("crypto").createHash("md4");
md4.update(Buffer.from("abc"));
assert.strictEqual(md4.digest("hex"), "a448017aaf21d8525fc10ae87aa6729d", "the MD4 of 'abc'");
const sha = require("crypto").createHash("sha256");
sha.update("abc");
assert.strictEqual(sha.digest("hex"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "every other hash is untouched");

// --- the connector has no query language, and says so instead of hanging
const source = read("src/service/connect/smbConnection.ts");
assert.match(source, /does not run queries; use the file tree instead/, "a query is refused with a sentence");
assert.match(source, /installMd4Fallback\(\)/, "the fallback is installed before the client is built");
assert.match(source, /require\("crypto"\) as typeof crypto/, "the patch lands on the real module, not the ES import wrapper");
assert.match(source, /readdir\("", \(error\)/, "connecting proves the credentials with a listing");

// --- the client's own unlink opens with an access mask Samba refuses, so the delete goes
// through DELETE access plus FileDispositionInformation
assert.match(source, /export function removeSmbFile/, "deleting a file has its own helper");
assert.match(source, /desiredAccess: DELETE \| FILE_READ_ATTRIBUTES \| SYNCHRONIZE/, "the handle asks for DELETE, as the protocol requires");
assert.match(source, /FileDispositionInformation/, "the delete-on-close flag is set on the handle");
assert.match(source, /client\.unlink\(filePath, \(error\)/, "a server that wants the broad mask still gets it");

// --- deleting a folder walks it depth first, because SMB refuses a folder with anything in it
const fileTree = read("src/model/fileTree/fileTreeBaseNode.ts");
assert.match(fileTree, /export async function removeFolderRecursively/, "folders are removed recursively");
assert.match(fileTree, /await removeFolderRecursively\(client, profile, childPath\)/, "a subfolder is entered before it is removed");
assert.match(read("src/model/fileTree/smbFileTreeClient.ts"), /removeSmbFile\(client\(\), path\)/, "files are deleted first, through the working delete");

// --- the tree and the registry know the type
const constants = read("src/common/constants.ts");
assert.match(constants, /SMB="SMB"/, "the type is in the enum");
assert.match(constants, /"ftpConnection", "sshConnection", "smbConnection",/, "a connection is recognised as one");
assert.match(read("src/service/databaseTypes.ts"), /\[DatabaseType\.SMB\][\s\S]{0,200}new SmbConnection\(node\)/, "the registry has a connector for it");
assert.match(read("src/provider/nodeFactory.ts"), /DatabaseType\.SMB\]: \(key, connectInfo\) => new SmbConnectionNode/, "the factory builds its node");
assert.match(read("src/model/interface/node.ts"), /this\.dbType != DatabaseType\.SMB/, "SMB gets no SQL dialect");

// --- the form and the picker offer it
const schema = read("src/vue/connect/formSchema.js");
assert.match(schema, /SMB: \{[\s\S]{0,200}databaseLabel: "Share"/, "the database field is labelled Share");
assert.match(schema, /SMB: \{[\s\S]{0,200}showSsl: false/, "there is no TLS switch to offer");
assert.match(read("src/vue/connect/catalog.js"), /SMB: \{[\s\S]{0,120}icon\/smb\.svg/, "the picker has an icon");
assert.match(read("src/vue/connect/defaults.js"), /SMB: \{[\s\S]{0,120}port: 445/, "port 445 by default");
assert.ok(fs.existsSync(path.join(root, "resources/icon/smb.svg")), "the icon file exists");

// --- the context menu reaches the file actions
const menu = JSON.parse(read("src/common/connectionMenu.json"));
const whenFor = (command) => menu.filter((item) => item.command === command).map((item) => item.when).join(" ");
for (const command of ["dbclient.ssh.file.new", "dbclient.ssh.folder.new", "dbclient.ssh.file.upload", "dbclient.ssh.file.delete", "dbclient.ssh.file.download"]) {
    assert.ok(whenFor(command).includes("smbFolder") || whenFor(command).includes("smbFile"), `${command} is offered on an SMB item`);
}
for (const command of ["dbclient.connection.edit", "dbclient.connection.open", "dbclient.connection.disable", "dbclient.connection.delete"]) {
    assert.ok(whenFor(command).includes("smbConnection"), `${command} is offered on an SMB connection`);
}

// a click on a file opens it, through the same command the other file trees use
assert.match(read("src/model/fileTree/fileTreeBaseNode.ts"), /command: "dbclient\.ssh\.file\.open"/, "a file opens on click");

// --- the same file icons as the other file trees
assert.strictEqual(fileIconFor("dump.sql"), fileIconFor("dump.sql"));
assert.ok(fileIconFor("dump.sql").endsWith("/ssh/sql.svg"), "a .sql file looks like SQL");
assert.ok(fileIconFor("readme.unknown").endsWith("/ssh/file.svg"), "anything else is a plain file");
assert.match(read("src/model/fileTree/fileTreeBaseNode.ts"), /fileIconFor\(name\)/, "every file tree uses the same helper");

// --- a session that dies is noticed, every request is bounded, and a failure names its target
(async () => {
    const { attempt, SMB_COMMAND_TIMEOUT_MS } = requireTs("src/model/fileTree/smbFileTreeClient.ts");
    const { SmbConnection, SMB_CONNECT_TIMEOUT_MS } = requireTs("src/service/connect/smbConnection.ts");

    assert.ok(SMB_COMMAND_TIMEOUT_MS >= 5000 && SMB_COMMAND_TIMEOUT_MS <= 60000, "a request gives up in a sensible time");
    assert.ok(SMB_CONNECT_TIMEOUT_MS >= 3000 && SMB_CONNECT_TIMEOUT_MS <= 30000, "and so does a login");

    // a request nobody answers rejects instead of hanging
    const started = Date.now();
    await assert.rejects(() => attempt("list", "share", () => { /* never answers */ }, 60), /got no answer within/, "a silent server is an error");
    assert.ok(Date.now() - started < 2000, "promptly");

    // the socket dying wakes the request at once
    const listeners = new Set();
    const waking = { onClose(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
    const pending = attempt("list", "share", () => {}, 5000, waking);
    setTimeout(() => listeners.forEach((listener) => listener()), 10);
    await assert.rejects(() => pending, /closed the session/, "a dropped session ends the request");
    assert.strictEqual(listeners.size, 0, "and the listener is released");

    // the message says which path, and does not repeat a code the library already printed
    await assert.rejects(
        () => attempt("delete", "dir/file.txt", (done) => done(Object.assign(new Error("STATUS_OBJECT_NAME_NOT_FOUND (0xC0000034) : not found"), { code: "STATUS_OBJECT_NAME_NOT_FOUND" })), 60),
        (error) => error.message.startsWith("dir/file.txt: ") && !/\[STATUS_/.test(error.message),
        "the target goes first, the code is not repeated",
    );

    // --- the connection: liveness from the socket, bounded login, a real close
    const connectionSource = read("src/service/connect/smbConnection.ts");
    assert.match(connectionSource, /public isAlive\(\): boolean/, "liveness is not just a flag");
    assert.match(connectionSource, /socket\.destroyed/, "the socket says whether the session is alive");
    assert.match(connectionSource, /public markDead\(\)/, "a dead session can be declared dead");
    assert.match(connectionSource, /public onClose\(listener/, "and a request can wait for the close");
    assert.match(connectionSource, /SMB_CONNECT_TIMEOUT_MS/, "the login is bounded");
    assert.match(connectionSource, /this\.client = this\.newClient\(\)/, "a dead client is replaced, it cannot be reused");

    // --- the client: every action retries once after a re-login, and uploads can replace a file
    const clientSource = read("src/model/fileTree/smbFileTreeClient.ts");
    for (const operation of ["list", "read", "download", "upload", "create folder", "delete", "remove folder"]) {
        assert.match(clientSource, new RegExp(`retrying\\("${operation}"`), `${operation} recovers after a dead session`);
    }
    assert.match(clientSource, /AvailabilityRegistry\.markOnline\(connectKey\)/, "and the row goes green once it works");
    assert.match(clientSource, /will not overwrite, removing the old file first/, "a share that refuses overwrite gets the delete first");
    assert.match(clientSource, /flags: "w"/, "and a new file is written in place");

    console.log("smb: a share is a UNC path, paths have no leading slash, and NTLM gets its MD4 back");
    console.log("smb: a dead session is noticed, every request is bounded, and a failure names its target");
    process.exit(0);
})().catch((error) => { console.error("FAIL", error && error.stack); process.exit(1); });
