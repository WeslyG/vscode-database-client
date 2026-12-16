// The connect form answers two questions that had no test: what does picking a database type
// fill in, and what does a pasted connection string mean. Both lived inside watchers, so the
// only way to check them was to open the panel and try a server.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { connectionDefaults, defaultsFor } = requireTs("src/vue/connect/defaults.js");
const { parseConnectionUrl } = requireTs("src/vue/connect/connectionUrl.js");

function reusedEditPanel() {
    const { compileSfc } = require("./ui/mount");
    const file = require("path").resolve(__dirname, "../src/vue/connect/index.vue");
    const component = { exports: {} };
    const events = {
        on(name, fn) { this[name] = fn; return this; },
        emit() {}
    };
    // Exercise the real edit-message handler twice on the same panel instance.
    const load = new Function("module", "exports", "require", "document", compileSfc(file));
    load(component, component.exports, name => {
        if (name === "vue") return require("vue");
        if (name === "../util/vscode") return { getVscodeEvent: () => events };
        return {};
    }, { addEventListener() {} });
    const form = component.exports.default;
    const vm = { ...form.data(), ...form.methods, $route: { name: "connect" } };
    form.mounted.call(vm);
    const a = { host: "jump", password: "sentinel-ssh", passphrase: "sentinel-pp", algorithms: { cipher: ["aes"] } };
    events.edit({ key: "A", usingSSH: true, ssh: a });
    assert.equal(vm.connectionOption.ssh.password, "sentinel-ssh");
    events.error("Storage unavailable");
    assert.equal(vm.connect.error, true);
    assert.equal(vm.connectionOption.ssh.password, "sentinel-ssh");
    events.edit({ key: "B", usingSSH: false });
    assert.equal(vm.connect.error, false, "A's error does not follow B");
    assert.deepStrictEqual(vm.connectionOption.ssh, form.data().connectionOption.ssh);
    assert.doesNotMatch(vm.initialSnapshot, /sentinel/);
    vm.connectionOption.ssh.algorithms.cipher.push("other");
    events.edit({ key: "C", usingSSH: false });
    assert.deepStrictEqual(vm.connectionOption.ssh.algorithms.cipher, []);
}

async function test() {
    reusedEditPanel();
    // --- defaults start from localhost, whatever the type
    assert.deepStrictEqual(defaultsFor("MySQL"), {
        host: "127.0.0.1",
        user: "root",
        port: 3306,
        database: null,
    });
    assert.deepStrictEqual(defaultsFor("PostgreSQL"), {
        host: "127.0.0.1",
        user: "postgres",
        encrypt: false,
        port: 5432,
        database: "postgres",
    });
    // SSH keeps the host and nothing else
    assert.deepStrictEqual(defaultsFor("SSH"), { host: "127.0.0.1" });
    // an unknown type must not leave the form half-filled
    assert.deepStrictEqual(defaultsFor("NoSuchDatabase"), { host: "127.0.0.1" });
    assert.deepStrictEqual(defaultsFor(undefined), { host: "127.0.0.1" });

    // --- every default names a real field and no entry is empty by accident
    for (const [type, values] of Object.entries(connectionDefaults)) {
        assert.ok(Object.keys(values).length > 0, `${type} has no defaults`);
        for (const value of Object.values(values)) {
            assert.notStrictEqual(value, undefined, `${type} sets a field to undefined`);
        }
    }
    // the types the picker offers that carry defaults are the ones the form knows about
    for (const type of ["MySQL", "PostgreSQL", "MongoDB", "Redis", "Cassandra", "ClickHouse", "S3", "Kafka"]) {
        assert.ok(connectionDefaults[type], `${type} has defaults`);
    }

    // --- a pasted URL fills the fields and strips what it consumed
    assert.deepStrictEqual(parseConnectionUrl("mysql://root:secret@127.0.0.1:3306/app"), {
        user: "root",
        password: "secret",
        host: "127.0.0.1",
        port: "3306",
    });
    // mongodb+srv has no port, and the srv prefix is recorded
    assert.deepStrictEqual(parseConnectionUrl("mongodb+srv://user:pass@cluster.example/db"), {
        srv: true,
        user: "user",
        password: "pass",
        host: "cluster.example",
    });
    // a URL without credentials must not invent them
    assert.deepStrictEqual(parseConnectionUrl(""), {});
    assert.deepStrictEqual(parseConnectionUrl(undefined), {});

    // and the form starts on localhost for every type, so host is always set
    assert.strictEqual(defaultsFor("Redis").host, "127.0.0.1");
    assert.strictEqual(defaultsFor("Kafka").port, null, "Kafka carries its port in the host");

    console.log("connectForm: per-type defaults and connection-string parsing");
}

test().then(
    () => process.exit(0),
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
