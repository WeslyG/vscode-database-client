// The SOCKS proxy command line.
//
// The button used to run `cmd /c start ssh ... root@host`: nothing happened on macOS or Linux, and on
// Windows it ignored the user that was configured. The arguments are a pure function now, so the
// parts that were wrong can be checked without starting an ssh client.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root, requireTs } = require("./testSetup");

const { socksProxyArgs, SOCKS_PROXY_ADDRESS } = requireTs("src/model/ssh/socksProxy.ts");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const config = (extra = {}) => ({ host: "bastion.example", port: 2222, username: "deploy", ...extra });

// --- the shape of the command
{
    const args = socksProxyArgs(config());
    assert.strictEqual(args[0], "-qTnN", "quiet, no tty, no command, no stdin");
    assert.deepStrictEqual(args.slice(1, 3), ["-D", "127.0.0.1:1080"], "the proxy address");
    assert.deepStrictEqual(args.slice(3, 5), ["-p", "2222"], "the configured port, as a string");
    assert.strictEqual(args[args.length - 1], "deploy@bastion.example", "the configured user, not root");
    assert.strictEqual(args.length, 6, "nothing else is passed");
    assert.strictEqual(SOCKS_PROXY_ADDRESS, "127.0.0.1:1080");
}

// --- a private key is used when there is one
{
    const args = socksProxyArgs(config({ privateKeyPath: "/home/me/.ssh/id_ed25519" }));
    const keyAt = args.indexOf("-i");
    assert.ok(keyAt > 0, "the key flag is there");
    assert.strictEqual(args[keyAt + 1], "/home/me/.ssh/id_ed25519");
    assert.strictEqual(args[args.length - 1], "deploy@bastion.example", "the destination stays last");
    // a key path with a space stays one argument: the system ssh reads argv, not a shell line
    const spaced = socksProxyArgs(config({ privateKeyPath: "/home/me/My Keys/id_rsa" }));
    assert.ok(spaced.includes("/home/me/My Keys/id_rsa"), "the path is not split or quoted");
}

// --- the port is whatever was configured, including the default
{
    assert.ok(socksProxyArgs(config({ port: 22 })).includes("22"));
    assert.ok(socksProxyArgs(config({ port: "2200" })).includes("2200"), "a port typed into the form arrives as a string");
}

// --- no shell is involved, so nothing needs quoting
{
    for (const arg of socksProxyArgs(config())) {
        assert.ok(!/[;&|`$]/.test(arg), `${arg} carries no shell syntax`);
    }
}

// --- the node asks this module instead of building the command itself
{
    const node = read("src/model/ssh/sshConnectionNode.ts");
    assert.match(node, /socksProxyArgs\(this\.sshConfig\)/);
    assert.ok(!/"-qTnN"/.test(node), "the node no longer carries the arguments");
    assert.ok(!/spawn\(\s*"cmd"/.test(node), "and no longer starts it through cmd");
    assert.ok(!/@\$\{this\.sshConfig\.host\}/.test(node), "and does not build the destination itself");
}

console.log("socksProxy: proxy address, port, user, optional key, no shell quoting");
