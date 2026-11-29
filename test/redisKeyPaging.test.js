// A keyspace is not a list. With 10k keys the tree showed the first SCAN page and nothing
// else: scanKeys always started from cursor "0", so a second page would have repeated the
// first, and nothing ever asked for one. These are the invariants that keep it a paged list.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const connection = read("src/service/connect/redisConnection.ts");
const base = read("src/model/redis/redisBaseNode.ts");
const db = read("src/model/redis/dbNode.ts");
const folder = read("src/model/redis/folderNode.ts");
const more = read("src/model/redis/moreNode.ts");

// the connection: a real cursor, and an answer to "are there more?"
assert.ok(!/client\.scan\("0"/.test(connection), "SCAN does not restart from 0 on every page");
assert.match(connection, /client\.scan\(this\.lastCursor/, "SCAN resumes from the stored cursor");
assert.match(connection, /clusterCursors/, "every cluster master keeps its own cursor");
assert.match(connection, /get hasMore\(\)/, "the connection says whether keys are left");
assert.match(connection, /resetCursor\(\)/, "a new walk can be started");

// the node: one page at a time, and the flag is remembered on the node - the connection is
// shared, so two databases would otherwise overwrite each other's answer
assert.match(base, /pageLimit = \d+/, "a page is capped");
assert.match(base, /this\.hasMore = connection\.hasMore/, "the node keeps the answer");
assert.match(base, /if \(first\) \{\s*connection\.resetCursor\(\)/, "only the first page resets the walk");

// the database node: a page, a load-more row, accumulation, and no rescan on plain expansion
assert.match(db, /getChildren\(force: boolean = false\)/, "expansion alone does not rescan");
assert.match(db, /if \(force \|\| !this\.keyList/, "only a refresh or a cold node rescans");
assert.match(db, /new RedisMoreNode\(this\)/, "the list ends with a load-more row");
assert.match(db, /canLoadMore\(\)/, "the row appears only while the list may grow");
assert.match(base, /maxKeys = \d+/, "there is a ceiling on how many keys are drawn");
assert.match(base, /canLoadMore\(\): boolean \{[\s\S]*?maxKeys/, "past the ceiling no more pages are offered");
assert.match(db, /getKeyList\(false\)/, "the next page continues the walk");
assert.match(db, /this\.keyList = \[\.\.\.\(this\.keyList \|\| \[\]\), \.\.\.list\]/, "pages accumulate");
assert.match(db, /this\.keyList = null;/, "a new filter drops the old pages");

// folders page the same way
assert.match(folder, /getChildren\(force: boolean = false\)/, "a folder does not rescan on expansion");
assert.match(folder, /new RedisMoreNode\(this\)/, "a folder offers the rest of its keys");
assert.match(folder, /getKeyList\(false\)/, "a folder continues its own walk");

// the row itself
assert.match(more, /dbclient\.redis\.more/, "the row has a command");
assert.match(more, /getNextPage\(\)/, "clicking it asks for the next page");
assert.match(read("src/commands/remote.ts"), /'dbclient\.redis\.more':/, "the command is registered");

// the old dead code that pretended to page is gone
assert.ok(!/hasLeftData/.test(db), "the unused hasLeftData helper is gone");

console.log("redisKeyPaging: one SCAN page at a time, with a load-more row");
