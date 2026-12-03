// Which Redis command a type gets, and how the answer is shaped for the key page.
//
// This used to be three switches inside the tree node, next to the panel wiring, with no test:
// a hash delete sends HDEL, a list delete LREM, a set delete SREM, a sorted set ZREM. A wrong
// command there deletes the wrong thing, so the commands are recorded here and compared exactly.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, root } = require("./testSetup");

const { readKeyDetail, addKeyMember, removeKeyMember, setKeyString } = requireTs("src/model/redis/redisKeyValue.ts");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

/** A stand-in for ioredis: answers the commands and remembers every call. */
const fakeClient = (answers = {}) => {
    const calls = [];
    const record = (name) => async (...args) => {
        calls.push([name, ...args]);
        return typeof answers[name] === "function" ? answers[name](...args) : answers[name];
    };
    const client = {
        calls,
        of: (name) => calls.filter((call) => call[0] === name),
        type: record("type"),
        get: record("get"),
        hgetall: record("hgetall"),
        lrange: record("lrange"),
        smembers: record("smembers"),
        zrange: record("zrange"),
        xrange: record("xrange"),
        ttl: record("ttl"),
        set: record("set"),
        hset: record("hset"),
        rpush: record("rpush"),
        sadd: record("sadd"),
        zadd: record("zadd"),
        hdel: record("hdel"),
        lrem: record("lrem"),
        srem: record("srem"),
        zrem: record("zrem"),
    };
    return client;
};

(async () => {
    // --- reading: every type has its own command, and two of them need reshaping
    {
        const client = fakeClient({
            type: "string",
            get: "hello",
            ttl: -1,
        });
        const detail = await readKeyDetail(client, "greeting");
        assert.deepStrictEqual(client.calls, [["type", "greeting"], ["get", "greeting"], ["ttl", "greeting"]]);
        assert.deepStrictEqual(detail, { res: { content: "hello", type: "string", name: "greeting", ttl: -1 } });
    }

    {
        const client = fakeClient({
            type: "hash",
            hgetall: { name: "Ada", role: "admin" },
            ttl: 300,
        });
        const detail = await readKeyDetail(client, "user");
        assert.deepStrictEqual(client.of("hgetall"), [["hgetall", "user"]], "a hash is read with HGETALL");
        assert.deepStrictEqual(
            detail.res.content,
            [{ key: "name", value: "Ada" }, { key: "role", value: "admin" }],
            "a hash becomes rows of key and value",
        );
        assert.strictEqual(detail.res.ttl, 300, "the ttl comes back with the value");
    }

    {
        const client = fakeClient({ type: "list", lrange: ["a", "b", "c"], ttl: -1 });
        const detail = await readKeyDetail(client, "queue");
        assert.deepStrictEqual(client.of("lrange"), [["lrange", "queue", 0, -1]], "the whole list, -1 is the last element");
        assert.deepStrictEqual(detail.res.content, ["a", "b", "c"]);
    }

    {
        const client = fakeClient({ type: "set", smembers: ["x", "y"], ttl: -1 });
        const detail = await readKeyDetail(client, "tags");
        assert.deepStrictEqual(client.of("smembers"), [["smembers", "tags"]]);
        assert.deepStrictEqual(detail.res.content, ["x", "y"]);
    }

    {
        const client = fakeClient({ type: "zset", zrange: ["ada", "10", "bob", "7"], ttl: -1 });
        const detail = await readKeyDetail(client, "score");
        assert.deepStrictEqual(client.of("zrange"), [["zrange", "score", 0, -1, "WITHSCORES"]], "scores are asked for");
        assert.deepStrictEqual(
            detail.res.content,
            [{ member: "ada", score: 10 }, { member: "bob", score: 7 }],
            "the flat member/score answer becomes pairs",
        );
    }

    {
        // a truncated answer must not invent a member without a score
        const client = fakeClient({ type: "zset", zrange: ["ada", "10", "bob"], ttl: -1 });
        const detail = await readKeyDetail(client, "score");
        assert.deepStrictEqual(detail.res.content, [{ member: "ada", score: 10 }]);
    }

    {
        const client = fakeClient({ type: "stream", xrange: [["1-0", ["field", "value"]]], ttl: -1 });
        const detail = await readKeyDetail(client, "events");
        assert.deepStrictEqual(client.of("xrange"), [["xrange", "events", "-", "+", "COUNT", 100]], "the newest hundred");
        assert.deepStrictEqual(detail.res.content, [["1-0", ["field", "value"]]]);
    }

    {
        // a type the page does not know: no content, but the type, the name and the ttl are still
        // worth showing, so this must not throw
        const client = fakeClient({ type: "none", ttl: -2 });
        const detail = await readKeyDetail(client, "gone");
        assert.deepStrictEqual(detail, { res: { content: undefined, type: "none", name: "gone", ttl: -2 } });
        assert.deepStrictEqual(client.of("get"), [], "nothing is read for a type without a reader");
    }

    // --- adding: the command depends on the type, and a string has no add at all
    const addCases = [
        ["hash", ["hset", "k", "field", "value"]],
        ["list", ["rpush", "k", "value"]],
        ["set", ["sadd", "k", "value"]],
        ["zset", ["zadd", "k", 0, "value"]],
    ];
    for (const [type, expected] of addCases) {
        const client = fakeClient();
        const written = await addKeyMember(client, type, "k", { key: "field", value: "value" });
        assert.strictEqual(written, true, `${type}: the member is written`);
        assert.deepStrictEqual(client.calls, [expected], `${type}: one command, with the right arguments`);
    }
    {
        const client = fakeClient();
        const written = await addKeyMember(client, "string", "k", { value: "value" });
        assert.strictEqual(written, false, "a string is replaced, not extended");
        assert.deepStrictEqual(client.calls, [], "and nothing is sent");
    }

    // --- removing: one member of the right type, never the whole key
    const removeCases = [
        ["hash", ["hdel", "k", "member"]],
        ["list", ["lrem", "k", 0, "member"]],
        ["set", ["srem", "k", "member"]],
        ["zset", ["zrem", "k", "member"]],
    ];
    for (const [type, expected] of removeCases) {
        const client = fakeClient();
        const removed = await removeKeyMember(client, type, "k", "member");
        assert.strictEqual(removed, true, `${type}: the member is removed`);
        assert.deepStrictEqual(client.calls, [expected], `${type}: the member command, not DEL`);
    }
    {
        const client = fakeClient();
        const removed = await removeKeyMember(client, "string", "k", "member");
        assert.strictEqual(removed, false, "a string has no members");
        assert.deepStrictEqual(client.calls, [], "and nothing is sent");
    }

    // --- a string value is replaced with SET
    {
        const client = fakeClient();
        await setKeyString(client, "k", "new value");
        assert.deepStrictEqual(client.calls, [["set", "k", "new value"]]);
    }

    // --- the node keeps the panel wiring and no longer spells the commands out itself
    {
        const node = read(path.join("src", "model", "redis", "keyNode.ts"));
        for (const handler of ["route-keyView", "refresh", "update", "rename", "del", "ttl", "add", "deleteLine"]) {
            assert.ok(node.includes(`"${handler}"`), `the key page still handles "${handler}"`);
        }
        assert.match(node, /import \{[^}]*readKeyDetail[^}]*\} from "\.\/redisKeyValue"/, "the node uses the module");
        for (const command of ["hgetall(", "lrange(", "smembers(", "zrange(", "xrange(", "hset(", "rpush(", "sadd(", "zadd(", "hdel(", "lrem(", "srem(", "zrem("]) {
            assert.ok(!node.includes(`client.${command}`), `the node no longer calls client.${command} itself`);
        }
    }

    console.log("redisKeyValue: read shapes all six types, add and remove pick the right command per type, and a string has neither");
})();
