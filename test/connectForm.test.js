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
        if (name === "./defaults.js") return requireTs("src/vue/connect/defaults.js");
        if (name === "@/common/mongoUriTls") return requireTs("src/common/mongoUriTls.js");
        if (name === "../util/vscode") return { getVscodeEvent: () => events };
        return {};
    }, { addEventListener() {} });
    const form = component.exports.default;
    const vm = { ...form.data(), ...form.methods, $route: { name: "connect" } };
    form.mounted.call(vm);
    assert.strictEqual(vm.connectionOption.sslVerify, true);
    events.edit({ key: "tls", useSSL: true, sslVerify: false });
    assert.strictEqual(vm.connectionOption.sslVerify, false);
    events.edit({ key: "default", useSSL: true });
    assert.strictEqual(vm.connectionOption.sslVerify, true);
    events.edit({ key: "sql", dbType: "SqlServer" });
    assert.strictEqual(vm.connectionOption.encrypt, true);
    events.edit({ key: "sql", dbType: "SqlServer", encrypt: false });
    assert.strictEqual(vm.connectionOption.encrypt, false);
    function showsCertificates(node) {
        events.edit(node);
        vm.uriTls = form.computed.uriTls.call(vm);
        return !!form.computed.showCertificates.call(vm);
    }
    assert.ok(showsCertificates({ dbType: "SqlServer" }));
    assert.ok(!showsCertificates({ dbType: "SqlServer", encrypt: false, useSSL: true }));
    assert.ok(showsCertificates({ dbType: "MongoDB", connectionUrl: "mongodb+srv://db" }));
    assert.ok(showsCertificates({ dbType: "MongoDB", connectionUrl: "mongodb://db/?tls=true", useSSL: false }));
    assert.ok(!showsCertificates({ dbType: "MongoDB", connectionUrl: "mongodb://db/?tls=false", useSSL: true }));
    const es = { dbType: "ElasticSearch", host: "db:9200", scheme: "https", useSSL: false, sslVerify: false };
    assert.ok(showsCertificates(es), "a saved HTTPS scheme needs the opt-out warning");
    assert.strictEqual(vm.connectionOption.sslVerify, false);
    assert.ok(!showsCertificates({ ...es, host: "http://db", useSSL: true }));
    assert.ok(showsCertificates({ ...es, host: "https://db", scheme: "http" }));
    assert.ok(!showsCertificates({ ...es, scheme: "http" }));
    assert.strictEqual(vm.uriTls, undefined, "an implicit HTTP scheme leaves the SSL switch available");
    assert.ok(showsCertificates({ ...es, scheme: "http", useSSL: true }));
    assert.ok(!showsCertificates({ dbType: "S3", useSSL: true }));
    assert.ok(showsCertificates({ dbType: "Redis", useSSL: true }));
    assert.ok(!showsCertificates({ dbType: "Redis" }));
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

async function warningOnOptOut() {
    const { compileSfc } = require("./ui/mount");
    const { createSSRApp } = require("vue");
    const { renderToString } = require("vue/server-renderer");
    const file = require("path").resolve(__dirname, "../src/vue/connect/component/SSL.vue");
    const component = { exports: {} };
    new Function("module", "exports", "require", compileSfc(file))(component, component.exports, require);
    for (const sslVerify of [true, false]) {
        const app = createSSRApp(component.exports.default, { connectionOption: { sslVerify } });
        app.component("el-switch", { render() { return null; } });
        app.config.globalProperties.$t = key => key;
        const html = await renderToString(app);
        assert.equal(html.includes('role="alert"'), !sslVerify);
        assert.equal(html.includes("TLS verification warning"), !sslVerify);
    }
}

async function test() {
    reusedEditPanel();
    await warningOnOptOut();
    for (const type of ["Redis", "MongoDB", "MySQL", "PostgreSQL", "SqlServer", "Kafka", "Cassandra", "ElasticSearch", "Etcd"]) {
        assert.strictEqual(defaultsFor(type).sslVerify, true, type);
    }
    // --- defaults start from localhost, whatever the type
    assert.deepStrictEqual(defaultsFor("MySQL"), {
        host: "127.0.0.1",
        user: "root",
        sslVerify: true,
        port: 3306,
        database: null,
    });
    assert.deepStrictEqual(defaultsFor("PostgreSQL"), {
        host: "127.0.0.1",
        user: "postgres",
        sslVerify: true,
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
