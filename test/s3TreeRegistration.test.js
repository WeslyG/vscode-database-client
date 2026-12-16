const assert = require("assert");
const fs = require("fs");
const path = require("path");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

const pkg = JSON.parse(read("package.json"));
assert.strictEqual(pkg.dependencies["@aws-sdk/client-s3"], "^3.1085.0");
assert.strictEqual(pkg.dependencies["@aws-sdk/s3-request-presigner"], "^3.1085.0");

const webpackConfig = read("webpack.config.js");
assert.match(webpackConfig, /'@aws-sdk\/client-s3':\s*'commonjs @aws-sdk\/client-s3'/);
assert.match(webpackConfig, /'@aws-sdk\/s3-request-presigner':\s*'commonjs @aws-sdk\/s3-request-presigner'/);

const runtime = require("../scripts/package").runtimePackages();
for (const name of [
  "@aws-sdk/client-s3",  "@aws-sdk/s3-request-presigner",  "@smithy/core",  "@aws-sdk/checksums",
]) {
  assert.ok(runtime.has(name), name + " in VSIX runtime");
}

const constants = read("src/common/constants.ts");
assert.match(constants, /S3\s*=\s*"S3"/);
assert.match(constants, /S3_CONNECTION\s*=\s*"s3Connection"/);
assert.match(constants, /S3_BUCKET\s*=\s*"s3Bucket"/);
assert.match(constants, /S3_FOLDER\s*=\s*"s3Folder"/);
assert.match(constants, /S3_OBJECT\s*=\s*"s3Object"/);

const node = read("src/model/interface/node.ts");
assert.match(node, /public region\?: string/);
assert.match(node, /public endpoint\?: string/);
assert.match(node, /public accessKeyId\?: string/);
assert.match(node, /public secretAccessKey\?: string/);
assert.match(node, /public sessionToken\?: string/);
assert.match(node, /public bucket\?: string/);
assert.match(node, /public forcePathStyle\?: boolean/);
assert.match(node, /this\.dbType != DatabaseType\.S3/);

const registry = read("src/service/databaseTypes.ts");
assert.match(registry, /S3Connection/);
assert.match(registry, /\[DatabaseType\.S3\]:[\s\S]*?new S3Connection/);

const treeProvider = read("src/provider/nodeFactory.ts");
assert.match(treeProvider, /S3ConnectionNode/);
assert.match(treeProvider, /DatabaseType\.S3/);
assert.match(treeProvider, /new S3ConnectionNode/);
assert.match(read("src/provider/treeDataProvider.ts"), /this\.connectionKey/);

[
  "src/service/connect/s3Connection.ts",
  "src/model/s3/s3BaseNode.ts",
  "src/model/s3/s3ConnectionNode.ts",
  "src/model/s3/s3BucketNode.ts",
  "src/model/s3/s3FolderNode.ts",
  "src/model/s3/s3ObjectNode.ts",
].forEach((relativePath) => {
  assert.ok(fs.existsSync(path.resolve(__dirname, "..", relativePath)), `${relativePath} exists`);
});

// the command table moved out of commands.ts into src/commands/*
const commands = ["src/commands/connection.ts", "src/commands/object.ts", "src/commands/query.ts", "src/commands/remote.ts"]
  .map(read)
  .join("\n");

assert.match(commands, /S3BucketNode/);
assert.match(commands, /S3FolderNode/);
assert.match(commands, /S3ObjectNode/);
assert.match(commands, /['"]dbclient\.s3\.object\.open['"]/);
assert.match(commands, /['"]dbclient\.s3\.object\.download['"]/);
assert.match(commands, /['"]dbclient\.s3\.object\.delete['"]/);
assert.match(commands, /['"]dbclient\.s3\.object\.copy['"]/);
assert.match(commands, /['"]dbclient\.s3\.object\.presign['"]/);
assert.match(commands, /['"]dbclient\.s3\.object\.upload['"]/);
assert.match(commands, /['"]dbclient\.s3\.folder\.new['"]/);

const pkgText = read("package.json");
// the tree item menu moved out of the manifest into its own file
const menuText = read("src/common/connectionMenu.json");
assert.match(pkgText, /dbclient\.s3\.object\.open/);
assert.match(pkgText, /dbclient\.s3\.object\.download/);
assert.match(pkgText, /dbclient\.s3\.object\.delete/);
assert.match(pkgText, /dbclient\.s3\.object\.copy/);
assert.match(pkgText, /dbclient\.s3\.object\.presign/);
assert.match(pkgText, /dbclient\.s3\.object\.upload/);
assert.match(pkgText, /dbclient\.s3\.folder\.new/);
assert.match(pkgText + menuText, /viewItem =~ \/\^\(s3Bucket\|s3Folder\)\$\//);
assert.match(pkgText + menuText, /viewItem == s3Object/);

// Credentials reach the client through createS3ClientConfig, which reads them off
// the node directly (there is no account-bound AES layer any more).
const s3Connection = read("src/service/connect/s3Connection.ts");
assert.match(s3Connection, /node\.secretAccessKey/);
assert.match(s3Connection, /node\.sessionToken/);

console.log("s3TreeRegistration tests passed");
