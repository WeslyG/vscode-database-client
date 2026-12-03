// The label of an SSH host and the icon of the folder a person starts in.
//
// Both rules used to live inside the node classes, which cannot be built outside the bundle: the
// module graph of Node is circular and webpack is what sorts it out. They are functions now, and the
// nodes call them - so the rule is testable and the node keeps only the call.
const assert = require("assert");
const path = require("path");
const { requireTs } = require("./testSetup");

const { sshLabelOf } = requireTs("src/model/ssh/sshLabel.ts");
const { folderIconFor, HOME_FOLDER_ICON } = requireTs("src/model/fileTree/folderIcon.ts");

// --- an SSH host is shown as who logs in and where
{
    assert.strictEqual(sshLabelOf(undefined, undefined, { username: "root", host: "10.0.0.5" }), "root@10.0.0.5");
    assert.strictEqual(sshLabelOf("deploy", "jump.example.com", { username: "root", host: "10.0.0.5" }), "deploy@jump.example.com",
        "the fields the form saved win over the nested record");
    assert.strictEqual(sshLabelOf(undefined, "only-host", { username: "root" }), "root@only-host",
        "the two halves may come from different places");
    assert.strictEqual(sshLabelOf(undefined, undefined, undefined), "undefined@undefined",
        "a node without a record says so instead of throwing");
}

// --- the "home" folder of a share gets its own icon, everything else the default
{
    const resources = "/ext/resources";
    assert.strictEqual(folderIconFor("home", resources), path.join(resources, HOME_FOLDER_ICON));
    assert.strictEqual(folderIconFor("Home", resources), path.join(resources, HOME_FOLDER_ICON), "case does not matter");
    assert.strictEqual(folderIconFor(" HOME ", resources), path.join(resources, HOME_FOLDER_ICON), "nor does spacing");
    for (const other of ["etc", "homework", "home/user", "", undefined]) {
        assert.strictEqual(folderIconFor(other, resources), undefined, `${JSON.stringify(other)} is an ordinary folder`);
    }
}

// --- the nodes call the rules instead of carrying a copy
{
    const fs = require("fs");
    const { root } = require("./testSetup");
    const node = fs.readFileSync(path.join(root, "src/model/ssh/sshConnectionNode.ts"), "utf8");
    assert.match(node, /sshLabelOf\(this\.user, this\.host, this\.sshConfig\)/, "the label is the function's");
    assert.match(node, /folderIconFor\(name, Constants\.RES_PATH\)/, "the icon is the function's");
    assert.ok(!/=== "home"/.test(node), "the comparison is not in the node any more");
}

console.log("sshLabel: user@host from both places, the home folder icon, and the nodes calling them");
