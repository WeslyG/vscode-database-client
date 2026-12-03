// How a connection node is labelled in the tree, and what a closed one says.
//
// The block was copied into five connection nodes (kafka, neo4j, rabbitmq, s3, zookeeper); the
// policy is here now, and these are the four cases it has: no name, name preferred over the address,
// name shown beside the address, and a closed connection.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root, requireTs } = require("./testSetup");

const { connectionNaming, closedDescription } = requireTs("src/model/connectionNodeName.ts");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// --- a connection without a name is called by its address
{
    assert.deepStrictEqual(connectionNaming("db.example:9092", undefined, true), { label: "db.example:9092" });
    assert.deepStrictEqual(connectionNaming("db.example:9092", "", false), { label: "db.example:9092" });
}

// --- with preferConnectionName on, the name is the label and the address is gone from the tree
{
    assert.deepStrictEqual(connectionNaming("db.example:9092", "Orders broker", true), {
        label: "Orders broker",
        name: "Orders broker",
    });
}

// --- with it off, the address stays the label and the name goes to the description
{
    assert.deepStrictEqual(connectionNaming("db.example:9092", "Orders broker", false), {
        label: "db.example:9092",
        name: "Orders broker",
        description: "Orders broker",
    });
}

// --- a closed connection says so, keeping whatever description it had
{
    assert.strictEqual(closedDescription(undefined), " closed");
    assert.strictEqual(closedDescription("Orders broker"), "Orders broker closed");
    assert.strictEqual(closedDescription(true), " closed", "a boolean description is not printed");
}

// --- the five nodes use the shared policy instead of their own copy
{
    for (const file of [
        "src/model/kafka/kafkaConnectionNode.ts",
        "src/model/neo4j/neo4jConnectionNode.ts",
        "src/model/rabbitmq/rabbitmqConnectionNode.ts",
        "src/model/s3/s3ConnectionNode.ts",
        "src/model/zookeeper/zookeeperConnectionNode.ts",
    ]) {
        const source = read(file);
        assert.match(source, /applyConnectionNaming\(/, `${file} asks the module for its name`);
        assert.ok(!/preferConnectionName/.test(source), `${file} no longer decides the policy itself`);
        assert.ok(!/\+ " closed"/.test(source), `${file} no longer writes the closed marker itself`);
    }
}

console.log("connectionNodeName: address, preferred name, name beside address, closed marker");
