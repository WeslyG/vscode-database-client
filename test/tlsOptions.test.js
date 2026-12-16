// TLS options are built in one place now. Every connector used to read the same five
// fields on its own, and they drifted: Kafka ignored verification entirely, and a missing
// certificate file surfaced as an ENOENT stack from inside a driver.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { requireTs } = require("./testSetup");

const { buildTlsOptions, tlsPolicy } = requireTs("src/service/connect/tls.ts");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "airdb-tls-"));
const caPath = path.join(dir, "ca.pem");
const certPath = path.join(dir, "client.pem");
const keyPath = path.join(dir, "client.key");
fs.writeFileSync(caPath, "-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----\n");
fs.writeFileSync(certPath, "-----BEGIN CERTIFICATE-----\nCERT\n-----END CERTIFICATE-----\n");
fs.writeFileSync(keyPath, "-----BEGIN PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----\n");

// --- off means off
assert.strictEqual(buildTlsOptions({}), undefined);
assert.strictEqual(buildTlsOptions({ useSSL: false, caPath }), undefined);

// --- only an explicit opt-out accepts an unverified peer
{
    const options = buildTlsOptions({ useSSL: true });
    assert.strictEqual(options.rejectUnauthorized, true);
    assert.strictEqual(options.ca, undefined, "no CA was given, so none is set");
    assert.strictEqual(options.cert, undefined);
    assert.strictEqual(options.key, undefined);
}
{
    const options = buildTlsOptions({ useSSL: true, sslVerify: true });
    assert.strictEqual(options.rejectUnauthorized, true);
}

// --- the three files are read, and only the ones that were given
{
    const options = buildTlsOptions({ useSSL: true, caPath, clientCertPath: certPath, clientKeyPath: keyPath });
    assert.ok(Buffer.isBuffer(options.ca));
    assert.match(options.ca.toString(), /CA/);
    assert.match(options.cert.toString(), /CERT/);
    assert.match(options.key.toString(), /KEY/);
}
{
    const options = buildTlsOptions({ useSSL: true, caPath });
    assert.ok(Buffer.isBuffer(options.ca));
    assert.strictEqual(options.cert, undefined);
    assert.strictEqual(options.key, undefined);
}

assert.strictEqual(buildTlsOptions({ useSSL: true, sslVerify: false }).rejectUnauthorized, false);
assert.strictEqual(buildTlsOptions({ useSSL: true, sslVerify: null }).rejectUnauthorized, true);

// --- Elasticsearch decides by scheme, so it forces TLS on
{
    const options = buildTlsOptions({ useSSL: false, caPath }, { enabled: true });
    assert.ok(options, "an https URL turns TLS on even when the switch is off");
    assert.strictEqual(options.rejectUnauthorized, true);
}

// --- a bad path says which field is wrong
{
    const missing = path.join(dir, "nope.pem");
    assert.throws(
        () => buildTlsOptions({ useSSL: true, caPath: missing }),
        (error) => /Cannot read the CA certificate/.test(error.message) && error.message.includes(missing),
        "a missing CA names the file",
    );
    assert.throws(
        () => buildTlsOptions({ useSSL: true, clientKeyPath: missing }),
        /Cannot read the client key/,
    );
}

// --- the policy is what the drivers that want paths read
assert.deepStrictEqual(tlsPolicy({}), { enabled: false, verify: true, caPath: undefined, certPath: undefined, keyPath: undefined });
assert.deepStrictEqual(
    tlsPolicy({ useSSL: true, sslVerify: true, caPath, clientCertPath: certPath, clientKeyPath: keyPath }),
    { enabled: true, verify: true, caPath, certPath, keyPath },
);

// Inspect the actual driver settings without opening sockets.
const { MongoConnection } = requireTs("src/service/connect/mongoConnection.ts");
const { MongoClient } = require("mongodb");
function mongo(connectionUrl, overrides) {
    const conn = new MongoConnection({ connectionUrl, ...overrides });
    return new MongoClient(conn.buildUrl(), conn.option).options;
}
for (const uri of ["mongodb://db/?tls=true", "mongodb://a,b/?SSL=true", "mongodb+srv://cluster.example.com"]) {
    const options = mongo(uri, { useSSL: false, caPath });
    assert.strictEqual(options.tls, true);
    assert.strictEqual(options.rejectUnauthorized, true);
    assert.strictEqual(options.tlsCAFile, caPath);
    assert.strictEqual(mongo(uri, { sslVerify: false }).rejectUnauthorized, false);
}
for (const uri of ["mongodb://db/?ssl=false", "mongodb+srv://cluster.example.com/?tls=false"]) {
    const options = mongo(uri, { useSSL: true, caPath });
    assert.strictEqual(options.tls, false);
    assert.strictEqual(options.tlsCAFile, undefined);
}
assert.strictEqual(mongo("mongodb://db", { useSSL: true }).tls, true);
assert.strictEqual(mongo("mongodb://db").tls, false);
for (const flag of ["tlsInsecure=true", "tlsAllowInvalidCertificates=true", "TLSAllowInvalidHostnames=true",
    "rejectUnauthorized=false", "TLSInsecure=true&tlsinsecure=false"]) {
    assert.throws(() => mongo("mongodb://db/?tls=true&" + flag), /verification/i);
}
assert.strictEqual(mongo("mongodb://db/?tls=true&tlsInsecure=false").rejectUnauthorized, true);
assert.strictEqual(mongo("mongodb://db/?tls=true&tlsInsecure=true", { sslVerify: false }).rejectUnauthorized, false);
assert.throws(() => mongo("mongodb://db/?tls=true&ssl=false"), /tls\/ssl/i);

const mysql = require("mysql2");
mysql.createConnection = options => ({ options });
class FakeRedis {
    constructor(options) { this.options = options; }
    on() {}
}
require.cache[require.resolve("ioredis")] = { exports: FakeRedis, loaded: true };
const { MysqlConnection } = requireTs("src/service/connect/mysqlConnection.ts");
const { RedisConnection } = requireTs("src/service/connect/redisConnection.ts");
for (const node of [{}, { useSSL: true }, { useSSL: true, sslVerify: true }, { useSSL: true, sslVerify: false }]) {
    const ssl = new MysqlConnection(node).con.options.ssl;
    const tls = new RedisConnection(node).client.options.tls;
    const verify = node.sslVerify !== false;
    assert.deepStrictEqual(ssl, node.useSSL ? { rejectUnauthorized: verify, verifyIdentity: verify } : undefined);
    assert.deepStrictEqual(tls, node.useSSL ? { rejectUnauthorized: verify } : undefined);
}

fs.rmSync(dir, { recursive: true, force: true });
console.log("tlsOptions: policy, files, verification and clear errors");
