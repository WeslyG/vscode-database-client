const assert = require("assert");
const fs = require("fs");
const path = require("path");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

const pkg = read("package.json");
// the tree item menu moved out of the manifest into its own file
const menuText = read("src/common/connectionMenu.json");
assert.match(pkg, /dbclient\.kafka\.topic\.view/);
assert.match(pkg, /dbclient\.kafka\.topic\.send/);
assert.match(pkg + menuText, /viewItem == kafkaTopic/);

// the command table moved out of commands.ts into src/commands/*
const commands = ["src/commands/connection.ts", "src/commands/object.ts", "src/commands/query.ts", "src/commands/remote.ts"]
  .map(read)
  .join("\n");

assert.match(commands, /KafkaTopicNode/);
assert.match(commands, /['"]dbclient\.kafka\.topic\.view['"]/);
assert.match(commands, /['"]dbclient\.kafka\.topic\.send['"]/);
assert.match(commands, /topicNode\.viewMessages\(\)/);
assert.match(commands, /topicNode\.sendMessage\(\)/);

const topicNode = read("src/model/kafka/kafkaTopicNode.ts");
assert.match(topicNode, /ViewManager\.createWebviewPanel/);
assert.match(topicNode, /route["']?, ["']kafkaMessageViewer["']/);
assert.match(topicNode, /route["']?, ["']kafkaMessageProducer["']/);
assert.match(topicNode, /readKafkaMessages/);
assert.match(topicNode, /sendKafkaMessage/);

const main = read("src/vue/main.js");
assert.match(main, /kafkaMessageViewer/);
assert.match(main, /kafkaMessageProducer/);

assert.ok(fs.existsSync(path.resolve(__dirname, "../src/vue/kafka/messageViewer.vue")));
assert.ok(fs.existsSync(path.resolve(__dirname, "../src/vue/kafka/messageProducer.vue")));

console.log("kafkaWebviewRegistration tests passed");
