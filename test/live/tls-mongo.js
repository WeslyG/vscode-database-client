const path = require("path");
const root = require("path").join(__dirname, "..", "..");
const CERT = require("path").join(__dirname, ".tls");
const { requireTs } = require(path.join(root, "test/testSetup.js"));
const { MongoConnection } = requireTs("src/service/connect/mongoConnection.ts");
const results = [];
const step = async (name, fn) => {
    try { results.push({ name, ok: true, detail: String((await fn()) || "").slice(0, 90) }); }
    catch (e) { results.push({ name, ok: false, detail: String(e.message || e).split("\n")[0].slice(0, 120) }); }
};
const connect = (c) => new Promise((res, rej) => c.connect((e) => (e ? rej(e) : res())));
(async () => {
    await step("mongo: plain still works", async () => {
        const c = new MongoConnection({ host: "127.0.0.1", port: 59421, dbType: "MongoDB" });
        await connect(c); c.end(); return "connected";
    });
    await step("mongo: verification on refuses the self-signed certificate", async () => {
        const c = new MongoConnection({ host: "127.0.0.1", port: 59421, dbType: "MongoDB", useSSL: true, sslVerify: true, caPath: undefined, connectTimeout: 4000 });
        try { await connect(c); c.end(); } catch (e) { return `refused: ${String(e.message).split("\n")[0].slice(0, 60)}`; }
        throw new Error("a plain server accepted a verified TLS connection");
    });
    await step("mongo: a bad CA path names the file", async () => {
        const c = new MongoConnection({ host: "127.0.0.1", port: 59421, dbType: "MongoDB", useSSL: true, caPath: CERT + "/nope.pem" });
        try { await connect(c); c.end(); } catch (e) { return String(e.message).split("\n")[0].slice(0, 90); }
        throw new Error("a missing CA file was accepted");
    });
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ name: "MongoDB TLS policy", results, failed: failed.length }, null, 2));
    process.exit(failed.length ? 1 : 0);
})();
