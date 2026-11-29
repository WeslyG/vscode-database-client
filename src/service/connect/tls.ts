import * as fs from "fs";
import * as tls from "tls";
import { TlsNodeOptions } from "@/model/interface/nodeOptions";

/**
 * What the connection form asked for, without any driver's spelling of it.
 *
 * Every connector used to read useSSL/sslVerify/caPath/clientCertPath/clientKeyPath on its
 * own, and they drifted: Kafka ignored verification entirely, Redis and MySQL disagreed on
 * the default, and each one had its own idea of what an unset field looks like.
 */
export interface TlsPolicy {
    /** The user asked for TLS. */
    enabled: boolean;
    /** A certificate that does not chain to caPath is refused. Off by default: a
     *  self-signed certificate is the common case for a database on a private network. */
    verify: boolean;
    caPath?: string;
    certPath?: string;
    keyPath?: string;
}

export function tlsPolicy(node: TlsNodeOptions): TlsPolicy {
    return {
        enabled: node.useSSL === true,
        verify: node.sslVerify === true,
        caPath: node.caPath || undefined,
        certPath: node.clientCertPath || undefined,
        keyPath: node.clientKeyPath || undefined,
    };
}

export interface TlsOptionOverrides {
    /** Drivers that still accept TLS 1.0 (mysql2, ioredis) get told not to. */
    minVersion?: tls.SecureVersion;
    /** Callers whose scheme already says https (Elasticsearch) force TLS on. */
    enabled?: boolean;
}

/**
 * The options tls.connect, https.Agent, mysql2, pg, ioredis, cassandra and kafkajs all
 * accept. Returns undefined when TLS is off, which is what every one of them expects.
 *
 * Unset certificate fields are left out rather than set to null: the drivers treat a
 * missing key and an explicit null the same, and omitting keeps the object printable.
 */
export function buildTlsOptions(node: TlsNodeOptions, overrides: TlsOptionOverrides = {}): tls.ConnectionOptions | undefined {
    const policy = tlsPolicy(node);
    if (!(overrides.enabled ?? policy.enabled)) {
        return undefined;
    }
    const options: tls.ConnectionOptions = { rejectUnauthorized: policy.verify };
    if (policy.caPath) {
        options.ca = readTlsFile(policy.caPath, "CA certificate");
    }
    if (policy.certPath) {
        options.cert = readTlsFile(policy.certPath, "client certificate");
    }
    if (policy.keyPath) {
        options.key = readTlsFile(policy.keyPath, "client key");
    }
    if (overrides.minVersion) {
        options.minVersion = overrides.minVersion;
    }
    return options;
}

/**
 * A path that does not exist used to surface as an ENOENT stack from inside the driver,
 * with no hint about which field was wrong.
 */
function readTlsFile(filePath: string, what: string): Buffer {
    try {
        return fs.readFileSync(filePath);
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`Cannot read the ${what} at "${filePath}": ${reason}`);
    }
}
