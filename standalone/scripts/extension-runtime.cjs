const { isBuiltin } = require("node:module");
const { packages } = require("../../package-lock.json");

// These are esbuild externals. Other drivers (including Cassandra) are bundled.
const drivers = ["@clickhouse/client", "@duckdb/node-api", "amqplib", "oracledb"];
const optional = [
  // ssh2 accelerators and optional database integrations.
  "cpu-features", "./crypto/build/Release/sshcrypto.node",
  "pg-native", "cardinal", "encoding", "aws4", "mongodb-client-encryption",
  "@aws-sdk/credential-providers", "@mongodb-js/zstd", "gcp-metadata", "kerberos", "snappy", "socks"
];

function runtimeManifest(imports) {
  const used = [...new Set(imports)].filter(name =>
    !isBuiltin(name) && name !== "vscode" && !optional.includes(name)
  ).sort();
  if (used.join(",") !== drivers.join(",")) {
    throw new Error(`Review changed standalone runtime imports: ${used.join(", ")}`);
  }

  // The locked drivers have only one transitive JS dependency. DuckDB's
  // platform-specific native package is mandatory despite npm's optional flag.
  const binding = `@duckdb/node-bindings-${process.platform}-${process.arch}`;
  const names = [...used, "@duckdb/node-bindings", binding];
  const dependencies = {};
  for (const name of names) {
    const pkg = packages[`node_modules/${name}`];
    if (!pkg) throw new Error(`Missing locked standalone dependency: ${name}`);
    for (const child of Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies })) {
      if (!names.includes(child)) throw new Error(`Review new dependency ${child} of ${name}`);
    }
    dependencies[name] = pkg.version;
  }
  return { drivers: used, dependencies };
}

module.exports = { drivers, optional, runtimeManifest };
