// The connectors' TLS options against a server with a private CA.
const assert = require("node:assert/strict");
const path = require("path");
const root = require("path").join(__dirname, "..", "..");
const CERT = require("path").join(__dirname, ".tls");
const { requireTs } = require(path.join(root, "test/testSetup.js"));
const results = [];
const step = async (name, fn) => {
    try { results.push({ name, ok: true, detail: String((await fn()) || "").slice(0, 100) }); }
    catch (e) { results.push({ name, ok: false, detail: String(e.message || e).split("\n")[0].slice(0, 130) }); }
};
const connect = (conn) => new Promise((res, rej) => conn.connect((e) => (e ? rej(e) : res())));
const query = (conn, sql) => new Promise((res, rej) => conn.query(sql, (e, d) => (e ? rej(e) : res(d))));

(async () => {
    const { PostgreSqlConnection } = requireTs("src/service/connect/postgreSqlConnection.ts");
    const base = {
        dbType: "PostgreSQL", host: "127.0.0.1", port: 59411, user: "airdb", password: "airdb",
        database: "airdb", useSSL: true, caPath: CERT + "/ca.crt",
    };
    await step("pg: tls with ca", async () => {
        const conn = new PostgreSqlConnection(base);
        await connect(conn);
        const rows = await query(conn, "select ssl from pg_stat_ssl where pid = pg_backend_pid()");
        conn.end();
        if (!rows[0] || rows[0].ssl !== true) throw new Error("the server reports no ssl on the connection");
        return "encrypted";
    });
    await step("pg: tls with ca and client certificate", async () => {
        const conn = new PostgreSqlConnection({ ...base, clientCertPath: CERT + "/client.crt", clientKeyPath: CERT + "/client.key" });
        await connect(conn);
        const rows = await query(conn, "select ssl from pg_stat_ssl where pid = pg_backend_pid()");
        conn.end();
        if (!rows[0] || rows[0].ssl !== true) throw new Error("the server reports no ssl");
        return "encrypted with client certificate";
    });
    await step("pg: default verification rejects the untrusted CA", async () => {
        const conn = new PostgreSqlConnection({ ...base, caPath: undefined });
        try {
            await assert.rejects(connect(conn), /self[- ]signed certificate|unable to verify the first certificate|unable to get (?:local )?issuer certificate/i);
            return "untrusted certificate rejected";
        } finally { conn.end(); }
    });
    await step("pg: explicit opt-out accepts the untrusted CA", async () => {
        const conn = new PostgreSqlConnection({ ...base, caPath: undefined, sslVerify: false });
        try {
            await connect(conn);
            const rows = await query(conn, "select ssl from pg_stat_ssl where pid = pg_backend_pid()");
            assert.equal(rows[0].ssl, true);
            return "connected";
        } finally { conn.end(); }
    });
    await step("pg: plain connection still works", async () => {
        const conn = new PostgreSqlConnection({ ...base, useSSL: false });
        await connect(conn);
        const rows = await query(conn, "select ssl from pg_stat_ssl where pid = pg_backend_pid()");
        conn.end();
        assert.equal(rows[0].ssl, false);
        return "plain ok";
    });
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ name: "PostgreSQL TLS", results, failed: failed.length }, null, 2));
    process.exit(failed.length ? 1 : 0);
})();
