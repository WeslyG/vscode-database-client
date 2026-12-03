// The `INFO keyspace` answer: which databases the Redis tree lists, and how many keys it says
// they hold. The old parse split on CRLF and dropped the first and the last line unconditionally,
// so an answer without a trailing newline lost its last database and one with plain LF lost all.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, root } = require("./testSetup");

const { parseKeyspaceInfo } = requireTs("src/model/redis/redisInfo.ts");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const keys = (text) => {
    const parsed = parseKeyspaceInfo(text);
    return Object.fromEntries(Object.entries(parsed).map(([name, entry]) => [name, entry.keys]));
};

// --- the real answer, as a server sends it
const crlf = "# Keyspace\r\ndb0:keys=12,expires=3,avg_ttl=0\r\ndb2:keys=1,expires=0,avg_ttl=0\r\n";
assert.deepStrictEqual(keys(crlf), { db0: 12, db2: 1 });
assert.deepStrictEqual(parseKeyspaceInfo(crlf).db0, { keys: 12, expires: 3, avgTtl: 0 });

// --- the last database is not dropped when the answer does not end with a newline
assert.deepStrictEqual(keys("# Keyspace\r\ndb0:keys=12,expires=3,avg_ttl=0"), { db0: 12 });
assert.deepStrictEqual(keys("# Keyspace\ndb0:keys=12,expires=3,avg_ttl=0\ndb5:keys=7,expires=0,avg_ttl=0"), { db0: 12, db5: 7 });

// --- plain LF works as well as CRLF
assert.deepStrictEqual(keys("# Keyspace\ndb0:keys=2,expires=1,avg_ttl=0\n"), { db0: 2 });

// --- an empty keyspace is an empty answer, not a crash
assert.deepStrictEqual(parseKeyspaceInfo(""), {});
assert.deepStrictEqual(parseKeyspaceInfo("# Keyspace\n"), {}, "the header alone means no database has keys");
assert.deepStrictEqual(parseKeyspaceInfo(undefined), {});

// --- a line the parser does not understand is skipped, the rest still arrives
assert.deepStrictEqual(keys("garbage\ndb0:keys=4,expires=0,avg_ttl=0\n:keys=9\n"), { db0: 4 }, "a broken line does not hide the good ones");

// --- a missing field falls back instead of producing NaN
{
    const parsed = parseKeyspaceInfo("db0:keys=4\n");
    assert.deepStrictEqual(parsed.db0, { keys: 4, expires: 0, avgTtl: -1 }, "expires defaults to 0, avg_ttl to -1");
    const odd = parseKeyspaceInfo("db0:keys=abc,expires=1,avg_ttl=0");
    assert.deepStrictEqual(odd.db0, { keys: 0, expires: 1, avgTtl: 0 }, "a value that is not a number is not NaN");
}

// --- spaces around the separators do not break the fields
assert.deepStrictEqual(parseKeyspaceInfo("db0: keys=5, expires=0, avg_ttl=0").db0, { keys: 5, expires: 0, avgTtl: 0 });

// --- the node uses the parser and no longer has its own
{
    const node = read(path.join("src", "model", "redis", "redisConnectionNode.ts"));
    assert.match(node, /import \{ parseKeyspaceInfo \} from "\.\/redisInfo"/, "the node uses the module");
    assert.ok(!/private parseKeyspace/.test(node), "the local parser is gone");
    assert.match(node, /entry\.keys > 0/, "a database is listed when it holds keys");
}

console.log("redisKeyspace: CRLF and LF, no trailing newline, broken lines and missing fields all survive");
