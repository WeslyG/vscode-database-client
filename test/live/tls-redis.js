const path = require("path");
const root = require("path").join(__dirname, "..", "..");
const CERT = require("path").join(__dirname, ".tls");
const { requireTs } = require(path.join(root, "test/testSetup.js"));
const { RedisConnection } = requireTs("src/service/connect/redisConnection.ts");
const results = [];
const step = async (name, fn) => {
    try { results.push({ name, ok: true, detail: String((await fn()) || "").slice(0, 90) }); }
    catch (e) { results.push({ name, ok: false, detail: String(e.message || e).split("\n")[0].slice(0, 120) }); }
};
const connect = (conn) => new Promise((res, rej) => conn.connect((e) => (e ? rej(e) : res())));
const query = (conn, sql) => new Promise((res, rej) => conn.query(sql, (e, d) => (e ? rej(e) : res(d))));
(async () => {
    const base = { dbType: "Redis", host: "127.0.0.1", port: 59412, database: "0", useSSL: true, caPath: CERT + "/ca.crt" };
    await step("redis: tls with ca", async () => {
        const conn = new RedisConnection(base);
        await connect(conn);
        const pong = await query(conn, "ping");
        conn.end();
        return JSON.stringify(pong).slice(0, 40);
    });
    await step("redis: tls then set/get", async () => {
        const conn = new RedisConnection(base);
        await connect(conn);
        await query(conn, "set airdb:tls hello");
        const value = await query(conn, "get airdb:tls");
        conn.end();
        if (!JSON.stringify(value).includes("hello")) throw new Error(`got ${JSON.stringify(value).slice(0, 40)}`);
        return "hello";
    });
    await step("redis: verification on refuses the self-signed certificate", async () => {
        const conn = new RedisConnection({ ...base, caPath: undefined, sslVerify: true });
        try { await connect(conn); conn.end(); }
        catch (error) { return `refused: ${String(error.message).split("\n")[0].slice(0, 60)}`; }
        throw new Error("a self-signed certificate was accepted");
    });
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ name: "Redis TLS", results, failed: failed.length }, null, 2));
    process.exit(failed.length ? 1 : 0);
})();
