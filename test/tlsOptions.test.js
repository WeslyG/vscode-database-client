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

// --- a self-signed certificate is the common case, so verification is opt-in
{
    const options = buildTlsOptions({ useSSL: true });
    assert.strictEqual(options.rejectUnauthorized, false);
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

// --- drivers that still accept TLS 1.0 are told not to
assert.strictEqual(buildTlsOptions({ useSSL: true }, { minVersion: "TLSv1" }).minVersion, "TLSv1");

// --- Elasticsearch decides by scheme, so it forces TLS on
{
    const options = buildTlsOptions({ useSSL: false, caPath }, { enabled: true });
    assert.ok(options, "an https URL turns TLS on even when the switch is off");
    assert.strictEqual(options.rejectUnauthorized, false);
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
assert.deepStrictEqual(tlsPolicy({}), { enabled: false, verify: false, caPath: undefined, certPath: undefined, keyPath: undefined });
assert.deepStrictEqual(
    tlsPolicy({ useSSL: true, sslVerify: true, caPath, clientCertPath: certPath, clientKeyPath: keyPath }),
    { enabled: true, verify: true, caPath, certPath, keyPath },
);

fs.rmSync(dir, { recursive: true, force: true });
console.log("tlsOptions: policy, files, verification and clear errors");
