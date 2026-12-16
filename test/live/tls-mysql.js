const assert = require("node:assert/strict");
const path = require("path");
const root = require("path").join(__dirname, "..", "..");
const CERT = require("path").join(__dirname, ".tls");
const { requireTs } = require(path.join(root, "test/testSetup.js"));
const { MysqlConnection } = requireTs("src/service/connect/mysqlConnection.ts");
const results = [];
const step = async (name, fn) => {
    try { results.push({ name, ok: true, detail: String((await fn()) || "").slice(0, 90) }); }
    catch (e) { results.push({ name, ok: false, detail: String(e.message || e).split("\n")[0].slice(0, 120) }); }
};
const connect = (conn) => new Promise((res, rej) => conn.connect((e) => (e ? rej(e) : res())));
const query = (conn, sql) => new Promise((res, rej) => conn.query(sql, (e, d) => (e ? rej(e) : res(d))));
(async () => {
    const base = { dbType: "MySQL", host: "127.0.0.1", port: 59413, user: "root", password: "airdb", database: "airdb_reg", useSSL: true, caPath: CERT + "/ca.crt" };
    await step("mysql: tls with ca", async () => {
        const conn = new MysqlConnection(base);
        await connect(conn);
        const rows = await query(conn, "select variable_value from performance_schema.session_status where variable_name = 'Ssl_cipher'");
        conn.end();
        const cipher = rows[0] && Object.values(rows[0])[0];
        if (!cipher) throw new Error("the session reports no ssl cipher");
        return String(cipher);
    });
    await step("mysql: tls with client certificate", async () => {
        const conn = new MysqlConnection({ ...base, clientCertPath: CERT + "/client.crt", clientKeyPath: CERT + "/client.key" });
        await connect(conn);
        const rows = await query(conn, "select 1 as one");
        conn.end();
        return rows.length ? "ok" : "no rows";
    });
    await step("mysql: default verification rejects the untrusted CA", async () => {
        const conn = new MysqlConnection({ ...base, caPath: undefined });
        try {
            await assert.rejects(connect(conn), /self[- ]signed certificate|unable to verify the first certificate|unable to get (?:local )?issuer certificate/i);
            return "untrusted certificate rejected";
        } finally { conn.end(); }
    });
    await step("mysql: explicit opt-out accepts the untrusted CA", async () => {
        const conn = new MysqlConnection({ ...base, caPath: undefined, sslVerify: false });
        try {
            await connect(conn);
            const rows = await query(conn, "select variable_value from performance_schema.session_status where variable_name = 'Ssl_cipher'");
            assert.ok(Object.values(rows[0])[0]);
            return "connected";
        } finally { conn.end(); }
    });
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ name: "MySQL TLS", results, failed: failed.length }, null, 2));
    process.exit(failed.length ? 1 : 0);
})();
