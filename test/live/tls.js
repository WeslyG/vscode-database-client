// The connectors' TLS options against a server with a self-signed certificate.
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
    await step("pg: verification on refuses the self-signed certificate", async () => {
        const conn = new PostgreSqlConnection({ ...base, caPath: undefined, sslVerify: true });
        try {
            await connect(conn);
            conn.end();
        } catch (error) {
            return `refused: ${String(error.message).split("\n")[0].slice(0, 70)}`;
        }
        throw new Error("a self-signed certificate was accepted with verification on");
    });
    await step("pg: plain connection still works", async () => {
        const conn = new PostgreSqlConnection({ ...base, useSSL: false });
        await connect(conn);
        const rows = await query(conn, "select 1 as one");
        conn.end();
        return rows.length ? "plain ok" : "no rows";
    });
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ name: "PostgreSQL TLS", results, failed: failed.length }, null, 2));
    process.exit(failed.length ? 1 : 0);
})();
