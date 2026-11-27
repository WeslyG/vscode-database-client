// Elasticsearch 8 rejects a GET that carries a body: "request [GET /_cat/indices] does not
// support having a body". The connector set data to null next to a JSON content type on every
// request, which axios turns into a body, so the tree could not list indices against any
// server newer than 7.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { buildEsRequest } = requireTs("src/service/connect/esRequest.ts");

async function test() {
    // --- a bodyless request sends no data and no JSON content type
    const list = buildEsRequest("get /_cat/indices", "http://127.0.0.1:9200", 5000);
    assert.strictEqual(list.path, "/_cat/indices");
    assert.strictEqual(list.config.method, "get");
    assert.strictEqual(list.config.url, "http://127.0.0.1:9200/_cat/indices");
    assert.strictEqual(list.config.data, undefined, "no body for a GET");
    assert.strictEqual(list.config.headers, undefined, "no JSON content type without a body");
    assert.strictEqual(list.config.timeout, 5000);

    // --- a request with a body keeps both
    const search = buildEsRequest(
        'GET /products/_search\n{"query":{"match_all":{}},"size":2}',
        "http://127.0.0.1:9200"
    );
    assert.strictEqual(search.path, "/products/_search");
    assert.strictEqual(search.config.data, '{"query":{"match_all":{}},"size":2}\n');
    assert.deepStrictEqual(search.config.headers, { "Content-Type": "application/json" });

    // --- a path without a leading slash is fixed, and the default timeout is used
    const bare = buildEsRequest("get _cluster/health", "http://127.0.0.1:9200");
    assert.strictEqual(bare.path, "/_cluster/health");
    assert.strictEqual(bare.config.timeout, 2000);

    // --- an empty body line is not a body
    const empty = buildEsRequest("POST /idx/_refresh\n", "http://127.0.0.1:9200");
    assert.strictEqual(empty.config.data, "\n", "a newline is still a body: ES accepts POST");
    assert.deepStrictEqual(empty.config.headers, { "Content-Type": "application/json" });

    console.log("esRequest: bodyless requests carry no body, requests with a body keep theirs");
}

test().then(
    () => process.exit(0),
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
