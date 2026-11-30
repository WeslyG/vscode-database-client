process.on("warning", (w) => {
    console.log("WARNING:", w.name, "|", w.message);
    if (w.stack) console.log(String(w.stack).split("\n").slice(0, 8).join("\n"));
});
const path = require("path");
const { requireTs } = require(path.join("/Users/vlila/git/AirDB-vscode", "test/testSetup.js"));
const { KafkaConnection } = requireTs("src/service/connect/kafkaConnection.ts");
(async () => {
    const conn = new KafkaConnection({ host: "127.0.0.1", port: 59450, connectTimeout: 5000, requestTimeout: 30000 });
    await new Promise((res, rej) => conn.connect((e) => (e ? rej(e) : res())));
    console.log("connected");
    console.log("topics:", (await conn.listTopics()).slice(0, 3));
    process.exit(0);
})().catch((e) => { console.error("ERR", e.message); process.exit(1); });
