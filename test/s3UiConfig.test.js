const assert = require("assert");
const fs = require("fs");
const path = require("path");
const readConnectSource = require("./connectSource");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

const connect = readConnectSource();
assert.match(connect, /import S3 from "\.\/component\/S3\.vue"/);
assert.match(connect, /components: \{[\s\S]*S3/);
assert.match(connect, /S3:\s*\{[\s\S]*icon: require\("@\/\.\.\/resources\/icon\/s3\.svg"\)/);
assert.match(readConnectSource.groups(), /'S3'/);
assert.match(connect, /<S3\s+v-else-if="connectionOption\.dbType == 'S3'"/);
assert.match(connect, /connectionOption\.dbType == 'S3'/);
assert.match(readConnectSource.defaults(), /S3:[\s\S]*?region: "us\-east\-1"[\s\S]*?forcePathStyle: false[\s\S]*?requestTimeout: 30000/);
assert.match(connect, /\[[^\]]*'S3'[^\]]*\]\.includes\(connectionOption\.dbType\)/);

const component = read("src/vue/connect/component/S3.vue");
assert.match(component, /Region/);
assert.match(component, /Endpoint/);
assert.match(component, /Default Bucket/);
assert.match(component, /Access Key ID/);
assert.match(component, /Secret Access Key/);
assert.match(component, /Session Token/);
assert.match(component, /Path-style/);
assert.match(component, /connectionOption\.accessKeyId/);
assert.match(component, /connectionOption\.secretAccessKey/);
assert.match(component, /connectionOption\.forcePathStyle/);

const icon = read("resources/icon/s3.svg");
assert.match(icon, /<svg/);
assert.match(icon, /S3/);

console.log("s3UiConfig tests passed");
