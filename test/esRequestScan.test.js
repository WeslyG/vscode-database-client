// Reading an Elasticsearch REST request out of the editor: which lines are requests, where the
// body ends, and where the JSON parser stopped. The completion provider decides everything from
// this, and it had two defects that this file pins down.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, vscodeStub, root } = require("./testSetup");

const { matchRequestHeader, scanRequestBody, errorPositionOf, parseBody } = requireTs("src/model/es/provider/esRequestScan.ts");
const { ElasticMatch } = requireTs("src/model/es/provider/ElasticMatch.ts");
const { ElasticMatches } = requireTs("src/model/es/provider/ElasticMatches.ts");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// --- every method the bundled spec uses is recognised, in any case, with spaces around it
for (const method of ["GET", "POST", "PUT", "DELETE", "HEAD"]) {
    assert.deepStrictEqual(matchRequestHeader(`${method} /index/_search`), { method, path: "/index/_search" }, method);
}
assert.deepStrictEqual(matchRequestHeader("  get   /_cat/indices?v  "), { method: "get", path: "/_cat/indices?v" });
assert.deepStrictEqual(matchRequestHeader("PATCH /index/_doc/1"), { method: "PATCH", path: "/index/_doc/1" }, "PATCH is a real method too");
assert.deepStrictEqual(matchRequestHeader("GET /{index}/_search"), { method: "GET", path: "/{index}/_search" }, "a spec placeholder is still a path");
assert.deepStrictEqual(matchRequestHeader("HEAD /_cluster/health"), { method: "HEAD", path: "/_cluster/health" }, "the old pattern said HEADER and missed this");

// --- and the pattern keeps no state between lines: this is the bug that skipped requests
assert.ok(matchRequestHeader("GET /a"), "first line matches");
assert.ok(matchRequestHeader("POST /b"), "the line right after it matches as well");
assert.ok(matchRequestHeader("GET /c"), "and the one after that");

// --- things that are not requests
for (const line of ["", "   ", "# a comment", "GET", "GET /index extra", "{", "\"query\": {}", "GETX /index"]) {
    assert.strictEqual(matchRequestHeader(line), undefined, `${JSON.stringify(line)} is not a request`);
}

// --- a body on the lines after the method, up to the next request
assert.deepStrictEqual(
    scanRequestBody(["POST /index/_search", '{"query": {"match_all": {}}}', "GET /_cat/indices"], 0),
    { text: '{"query": {"match_all": {}}}', endLine: 1, endCharacter: 28 },
    "the body is the line between the two requests",
);
assert.deepStrictEqual(
    scanRequestBody(["POST /index/_search", "{", '  "query": {', '    "match_all": {}', "  }", "}", "GET /_cat"], 0),
    { text: '{\n  "query": {\n    "match_all": {}\n  }\n}', endLine: 5, endCharacter: 1 },
    "a multi-line body is collected until the braces balance",
);

// --- a bodyless request: the next line is already a request, so nothing is collected
assert.deepStrictEqual(scanRequestBody(["GET /_cat/indices", "GET /_cat/health"], 0), { text: "", endLine: -1, endCharacter: 1 }, "no body");
assert.deepStrictEqual(scanRequestBody(["GET /_cat/indices"], 0), { text: "", endLine: -1, endCharacter: 1 }, "end of document");
assert.deepStrictEqual(scanRequestBody([], 0), { text: "", endLine: -1, endCharacter: 1 }, "empty document");

// --- unbalanced braces run to the end of the document instead of stopping early
{
    const scan = scanRequestBody(["POST /index/_search", "{", '  "query": {'], 0);
    assert.strictEqual(scan.text, '{\n  "query": {');
    assert.strictEqual(scan.endLine, 2, "the scan went to the last line");
}

// --- the position the parser reports becomes a line and a character
assert.deepStrictEqual(errorPositionOf('{"a": 1,}', "Unexpected token } in JSON at position 8", 3), { line: 4, character: 8 });
assert.deepStrictEqual(errorPositionOf('{\n"a": 1,}', "Unexpected token } in JSON at position 10", 0), { line: 2, character: 8 }, "a multi-line body counts lines");
assert.strictEqual(errorPositionOf("{}", "some error without a position", 0), undefined);
assert.strictEqual(errorPositionOf("{}", "", 0), undefined);

// --- the body parses with comments, and a broken one says why
assert.deepStrictEqual(parseBody('{"a": 1}').ok, true);
assert.deepStrictEqual(parseBody('{\n// comment\n"a": 1\n}').ok, true, "comment-json allows comments");
assert.deepStrictEqual(parseBody('{"a": 1,}').ok, true, "comment-json accepts a trailing comma, which Elasticsearch does not - the body still opens");
{
    const broken = parseBody('{"a" 1}');
    assert.strictEqual(broken.ok, false);
    assert.ok(broken.message.length > 0, "a broken body says why");
}

// --- one request, as the completion provider sees it
const withEditor = (lines) => {
    const document = { lineCount: lines.length, lineAt: (index) => ({ lineNumber: index, text: lines[index] }) };
    vscodeStub.window.activeTextEditor = { document, selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } };
    return document;
};

{
    const lines = ["POST /index/_search", '{"query": {"match_all": {}}}'];
    withEditor(lines);
    const match = new ElasticMatch({ lineNumber: 0, text: lines[0] }, matchRequestHeader(lines[0]));
    assert.strictEqual(match.Method.Text, "POST");
    assert.strictEqual(match.Path.Text, "/index/_search");
    assert.strictEqual(match.HasBody, true);
    assert.strictEqual(match.Body.Text, lines[1]);
    assert.strictEqual(match.Range.start.line, 0);
    assert.strictEqual(match.Range.end.line, 1);
    assert.deepStrictEqual(match.Body.obj, { query: { match_all: {} } });
}
{
    const lines = ["GET /_cat/indices"];
    withEditor(lines);
    const match = new ElasticMatch({ lineNumber: 0, text: lines[0] }, matchRequestHeader(lines[0]));
    assert.strictEqual(match.HasBody, false, "a bodyless request has no body");
    assert.strictEqual(match.Body.Text, "");
    assert.strictEqual(match.Range.end.line, 0, "the range stops at the path");
}
{
    const lines = ["POST /index/_search", '{"a" 1}'];
    withEditor(lines);
    const match = new ElasticMatch({ lineNumber: 0, text: lines[0] }, matchRequestHeader(lines[0]));
    assert.strictEqual(match.HasBody, false);
    assert.ok(match.Error.Text, "a broken body keeps the parser message");
    assert.strictEqual(match.Range.end.line, 0, "without a body the request stops at its path");
}

// --- every request in a document is found, including consecutive ones
{
    const lines = ["GET /_cat/indices", "POST /index/_search", '{"query": {"match_all": {}}}', "DELETE /index"];
    withEditor(lines);
    const matches = new ElasticMatches(vscodeStub.window.activeTextEditor);
    assert.strictEqual(matches.Matches.length, 3, "three requests in a row are three matches, not one and a half");
    assert.deepStrictEqual(matches.Matches.map((match) => match.Method.Text), ["GET", "POST", "DELETE"]);
}

// --- the shared stateful regex and the wrong method name are gone
{
    for (const file of ["src/model/es/provider/ElasticMatch.ts", "src/model/es/provider/ElasticMatches.ts", "src/model/es/provider/esRequestScan.ts"]) {
        assert.ok(!/RegexMatch/.test(read(file)), `${file} has no shared regex`);
    }
    assert.match(read("src/model/es/provider/esRequestScan.ts"), /\(GET\|POST\|PUT\|DELETE\|HEAD\|PATCH\)/, "the method list has HEAD, not HEADER");
    assert.match(read("src/model/es/provider/ElasticMatches.ts"), /matchRequestHeader\(text\)/, "the scanner uses the module");
}

console.log("esRequestScan: methods, body ranges, parser positions, and consecutive requests are all found");
