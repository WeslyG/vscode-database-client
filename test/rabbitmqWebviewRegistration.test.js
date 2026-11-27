const assert = require("assert");
const fs = require("fs");
const path = require("path");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

const pkg = read("package.json");
// the tree item menu moved out of the manifest into its own file
const menuText = read("src/common/connectionMenu.json");
assert.match(pkg, /dbclient\.rabbitmq\.queue\.view/);
assert.match(pkg, /dbclient\.rabbitmq\.queue\.send/);
assert.match(pkg + menuText, /viewItem == rabbitmqQueue/);

// the command table moved out of commands.ts into src/commands/*
const commands = ["src/commands/connection.ts", "src/commands/object.ts", "src/commands/query.ts", "src/commands/remote.ts"]
  .map(read)
  .join("\n");

assert.match(commands, /RabbitMQQueueNode/);
assert.match(commands, /['"]dbclient\.rabbitmq\.queue\.view['"]/);
assert.match(commands, /['"]dbclient\.rabbitmq\.queue\.send['"]/);
assert.match(commands, /queueNode\.viewMessages\(\)/);
assert.match(commands, /queueNode\.sendMessage\(\)/);

const queueNode = read("src/model/rabbitmq/rabbitmqQueueNode.ts");
assert.match(queueNode, /ViewManager\.createWebviewPanel/);
assert.match(queueNode, /route["']?, ["']rabbitmqMessageViewer["']/);
assert.match(queueNode, /route["']?, ["']rabbitmqMessageProducer["']/);
assert.match(queueNode, /readRabbitMQMessages/);
assert.match(queueNode, /sendRabbitMQMessage/);
assert.match(queueNode, /publishMessage/);

const main = read("src/vue/main.js");
assert.match(main, /rabbitmqMessageViewer/);
assert.match(main, /rabbitmqMessageProducer/);

assert.ok(fs.existsSync(path.resolve(__dirname, "../src/vue/rabbitmq/messageViewer.vue")));
assert.ok(fs.existsSync(path.resolve(__dirname, "../src/vue/rabbitmq/messageProducer.vue")));

console.log("rabbitmqWebviewRegistration tests passed");
