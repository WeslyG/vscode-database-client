// An .es file is a "METHOD /path" line with a JSON body below it, and the query runner hands
// the connector statements with a ';' on the end. parseEsStatement is the one place that
// knows where the body starts and what to drop from it.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { parseEsStatement, EsRequest } = requireTs("src/model/es/esRequest.ts");

async function test() {
    // --- a plain GET
    assert.deepStrictEqual(parseEsStatement("get /_cat/indices"), {
        type: "get",
        path: "/_cat/indices",
        body: null,
    });

    // --- a body, with and without the terminator the runner appends
    const plain = parseEsStatement('GET /products/_search\n{"query":{"match_all":{}}}');
    assert.strictEqual(plain.type, "GET");
    assert.strictEqual(plain.path, "/products/_search");
    assert.strictEqual(plain.body, '{"query":{"match_all":{}}}');

    const terminated = parseEsStatement('GET /products/_search\n{"query":{"match_all":{}}};\n');
    assert.strictEqual(terminated.body, '{"query":{"match_all":{}}}', "the ';' is not part of the body");

    // --- a path without a leading slash is fixed
    assert.strictEqual(parseEsStatement("get _cluster/health").path, "/_cluster/health");

    // --- a body line that only holds the terminator is no body at all
    assert.strictEqual(parseEsStatement("POST /idx/_refresh\n;\n").body, null);

    // --- EsRequest.build rewrites the body, and used to throw on the terminator
    const rewritten = EsRequest.build('GET /products/_search\n{"from":0,"size":10};', (body) => {
        body.from = 100;
    });
    assert.strictEqual(rewritten, 'GET /products/_search\n{"from":100,"size":10}');

    const filtered = EsRequest.build('GET /products/_search\n{"query":{"match_all":{}}}', (body) => {
        body.query = { term: { brand: "Dell" } };
    });
    assert.deepStrictEqual(JSON.parse(filtered.split("\n")[1]), { query: { term: { brand: "Dell" } } });

    console.log("esStatement: the terminator and the body are separated once, for every caller");
}

test().then(
    () => process.exit(0),
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
