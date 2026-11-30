// The three file trees - FTP, SMB and SFTP - used to be three copies of the same node
// classes, and they had already drifted: FTP threw out of a failed listing while the other
// two drew the error in the branch, the delete confirmation said "Are you wang to delete this
// folder?" on one tree, and each one spelled a child path its own way. They now share a
// client interface, a profile and one base node; this checks the parts that are shared.
const assert = require("assert");
const { requireTs, vscodeStub } = require("./testSetup");

// the provider is required first on purpose: node.ts, the base of every tree item, is part of
// a module cycle (node -> serviceManager -> mockRunner -> tableGroup -> infoNode -> node) that
// only resolves when the provider is what loads it. The extension entry point does the same.
requireTs("src/provider/treeDataProvider.ts");

const { FTP_PROFILE } = requireTs("src/model/fileTree/ftpFileTreeClient.ts");
const { SMB_PROFILE } = requireTs("src/model/fileTree/smbFileTreeClient.ts");
const { SSH_PROFILE } = requireTs("src/model/fileTree/sshFileTreeClient.ts");
const { removeFolderRecursively, FileTreeBaseNode } = requireTs("src/model/fileTree/fileTreeBaseNode.ts");

// --- path conventions, the part that drifted most
assert.strictEqual(FTP_PROFILE.join("/", "logs"), "/logs", "FTP keeps a slash under the root");
assert.strictEqual(FTP_PROFILE.join("/logs", "app"), "/logs/app", "and one between the parts");
assert.strictEqual(SMB_PROFILE.join("", "docs"), "docs", "an SMB share has no leading slash");
assert.strictEqual(SMB_PROFILE.join("docs", "readme.txt"), "docs/readme.txt");
assert.strictEqual(SMB_PROFILE.join("docs/", "readme.txt"), "docs/readme.txt", "a doubled slash is normalised away");
assert.strictEqual(SSH_PROFILE.join("/", "home"), "/home", "SFTP is a POSIX path");
assert.strictEqual(SSH_PROFILE.join("/home", "vlila"), "/home/vlila");
assert.strictEqual(SSH_PROFILE.join("/home/", "vlila"), "/home/vlila", "a trailing slash does not double up");

// --- every type says which contexts the menus key on
for (const [name, profile] of Object.entries({ FTP: FTP_PROFILE, SMB: SMB_PROFILE, SSH: SSH_PROFILE })) {
    for (const key of ["connectionContext", "folderContext", "fileContext", "linkContext", "rootPath"]) {
        assert.ok(profile[key] !== undefined, `${name} has a ${key}`);
    }
    assert.strictEqual(typeof profile.join, "function", `${name} joins paths`);
}
assert.strictEqual(SMB_PROFILE.connectionContext, "smbConnection", "the context values stay what the menus expect");
assert.strictEqual(FTP_PROFILE.folderContext, "ftpFolder");
assert.strictEqual(SSH_PROFILE.folderContext, "folder", "an SSH folder is still a plain folder");

// --- deleting a folder empties it first, depth first, because no backend has a recursive rmdir
const calls = [];
const fakeClient = {
    async list(path) {
        calls.push(`list ${path}`);
        if (path === "docs") {
            return [
                { name: "a.txt", isDirectory: false, size: 1 },
                { name: "sub", isDirectory: true, size: 0 },
            ];
        }
        if (path === "docs/sub") {
            return [{ name: "b.txt", isDirectory: false, size: 2 }];
        }
        return [];
    },
    async removeFile(path) {
        calls.push(`file ${path}`);
    },
    async removeFolder(path) {
        calls.push(`folder ${path}`);
    },
};

async function test() {
    await removeFolderRecursively(fakeClient, SMB_PROFILE, "docs");
    assert.deepStrictEqual(calls, [
        "list docs",
        "file docs/a.txt",
        "list docs/sub",
        "file docs/sub/b.txt",
        "folder docs/sub",
        "folder docs",
    ], "the folder is emptied depth first and removed last");

    // --- a folder that cannot be read says why instead of throwing out of the tree
    class Stub extends FileTreeBaseNode {
        constructor() {
            super("stub");
            // the root of a tree is its connection node, and the children find the profile there
            this.contextValue = SMB_PROFILE.connectionContext;
            this.showHidden = false;
        }
        get ownProfile() {
            return SMB_PROFILE;
        }
        async getClient() {
            return { async list() { throw new Error("STATUS_ACCESS_DENIED"); } };
        }
        async children() {
            return this.listChildren("");
        }
    }
    const nodes = await new Stub().children();
    assert.strictEqual(nodes.length, 1, "a failed listing is one item, not an exception");
    assert.strictEqual(nodes[0].label, "STATUS_ACCESS_DENIED", "and it carries the reason");

    // --- hidden entries are filtered unless the connection asked for them, folders come first
    const listing = [
        { name: "z.txt", isDirectory: false, size: 1 },
        { name: ".hidden", isDirectory: false, size: 1 },
        { name: "b-dir", isDirectory: true, size: 0 },
        { name: "a-dir", isDirectory: true, size: 0 },
    ];
    class Listing extends Stub {
        async getClient() {
            return { async list() { return listing; } };
        }
    }
    const visible = await new Listing().children();
    assert.deepStrictEqual(visible.map((node) => node.label), ["a-dir", "b-dir", "z.txt"], "folders first, each group sorted, hidden dropped");

    const withHidden = new Listing();
    withHidden.showHidden = true;
    const all = await withHidden.children();
    assert.deepStrictEqual(all.map((node) => node.label), ["a-dir", "b-dir", ".hidden", "z.txt"], "hidden files appear when asked for");

    // --- an empty folder says so in words rather than rendering nothing
    class Empty extends Stub {
        async getClient() {
            return { async list() { return []; } };
        }
    }
    const empty = await new Empty().children();
    assert.strictEqual(empty.length, 1);
    assert.match(String(empty[0].label), /no files/i);

    // --- a file opens on click through the command the menus already use, and a link does not
    const { FileTreeFileNode, FileTreeFolderNode } = requireTs("src/model/fileTree/fileTreeBaseNode.ts");
    const parent = new Listing();
    const file = new FileTreeFileNode("dump.sql", parent, { name: "dump.sql", isDirectory: false, size: 42 }, "");
    assert.strictEqual(file.contextValue, "smbFile", "a file gets the type's file context");
    assert.strictEqual(file.command.command, "dbclient.ssh.file.open", "the shared open command");
    assert.strictEqual(file.folderPath, "dump.sql", "its path follows the type's join");
    assert.ok(String(file.iconPath).endsWith("/ssh/sql.svg"), "and the shared icon table");

    const link = new FileTreeFileNode("latest", parent, { name: "latest", isDirectory: false, size: 0, isLink: true }, "");
    assert.strictEqual(link.contextValue, "smbFile");
    assert.strictEqual(link.command, undefined, "a symlink is not followed by a click");
    assert.strictEqual(link.iconPath.id, "link", "it is drawn as a link");

    const folder = new FileTreeFolderNode("docs", parent, { name: "docs", isDirectory: true, size: 0 }, "");
    assert.strictEqual(folder.folderPath, "docs");
    assert.strictEqual(folder.contextValue, "smbFolder");
    assert.strictEqual(folder.collapsibleState, vscodeStub.TreeItemCollapsibleState.Collapsed, "a folder expands");

    // --- the connection nodes are built by the factory, and each one knows its own type
    const { createTreeNode } = requireTs("src/provider/nodeFactory.ts");
    // no `name` on the record: a named one would take over the label, which is what the
    // "prefer connection name" setting asks for and is checked elsewhere
    const saved = (fields) => Object.assign(Object.create(null), { key: "k", disable: false }, fields);
    const ssh = createTreeNode("k", saved({ dbType: "SSH", host: "example", port: 22, user: "vlila" }));
    assert.strictEqual(ssh.constructor.name, "SSHConnectionNode");
    assert.strictEqual(ssh.contextValue, "sshConnection", "the menu finds the SSH connection actions");
    assert.strictEqual(ssh.label, "vlila@example", "the label is built while the node is constructed");
    assert.strictEqual(ssh.profile, SSH_PROFILE, "and the node carries the SFTP path rules");

    const ftp = createTreeNode("k", saved({ dbType: "FTP", host: "example", port: 21, encoding: "utf8" }));
    assert.strictEqual(ftp.constructor.name, "FTPConnectionNode");
    assert.strictEqual(ftp.contextValue, "ftpConnection");
    assert.strictEqual(ftp.profile.rootPath, "/");

    const smb = createTreeNode("k", saved({ dbType: "SMB", host: "example", port: 445, database: "share" }));
    assert.strictEqual(smb.constructor.name, "SmbConnectionNode");
    assert.strictEqual(smb.contextValue, "smbConnection");
    assert.strictEqual(smb.description, "share", "the row says which share it is");

    // an open connection must be expandable in the list: the collapsible state is derived
    // from the context value, and the context value is only known after the node is built
    assert.strictEqual(ssh.collapsibleState, 1, "an open connection has a chevron");
    assert.strictEqual(ftp.collapsibleState, 1);
    assert.strictEqual(smb.collapsibleState, 1);
    const closed = createTreeNode("k", saved({ dbType: "SMB", host: "example", port: 445, disable: true }));
    assert.strictEqual(closed.collapsibleState, 0, "a closed connection is a leaf");

    // --- the base refuses to guess when it has no connection above it
    const orphan = new FileTreeFileNode("x", parent, { name: "x", isDirectory: false, size: 1 }, "");
    assert.strictEqual(orphan.profile, SMB_PROFILE, "a node takes the profile of the tree it is in");

    console.log("fileTree: one client interface, one profile, one set of actions for every share type");
}

test().catch((error) => {
    console.error(error);
    process.exit(1);
});
