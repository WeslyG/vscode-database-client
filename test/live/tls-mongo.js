const assert = require("node:assert/strict");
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
    const base = { host: "127.0.0.1", port: 59421, dbType: "MongoDB", useSSL: true, connectTimeout: 4000 };
    await step("mongo: tls with ca", async () => {
        const conn = new MongoConnection({ ...base, caPath: CERT + "/ca.crt" });
        try {
            await connect(conn);
            assert.ok(await conn.probe());
            return "connected";
        } finally { conn.end(); }
    });
    await step("mongo: default verification rejects the untrusted CA", async () => {
        const conn = new MongoConnection({ ...base, caPath: undefined });
        try {
            await assert.rejects(connect(conn), /self[- ]signed certificate|unable to verify the first certificate|unable to get (?:local )?issuer certificate/i);
            return "untrusted certificate rejected";
        } finally { conn.end(); }
    });
    await step("mongo: explicit opt-out accepts the untrusted CA", async () => {
        const conn = new MongoConnection({ ...base, caPath: undefined, sslVerify: false });
        try {
            await connect(conn);
            assert.ok(await conn.probe());
            return "connected";
        } finally { conn.end(); }
    });
    await step("mongo: a bad CA path names the file", async () => {
        const c = new MongoConnection({ host: "127.0.0.1", port: 59421, dbType: "MongoDB", useSSL: true, caPath: CERT + "/nope.pem" });
        try { await assert.rejects(connect(c), /nope\.pem/); }
        finally { c.end(); }
    });
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ name: "MongoDB TLS policy", results, failed: failed.length }, null, 2));
    process.exit(failed.length ? 1 : 0);
})();
