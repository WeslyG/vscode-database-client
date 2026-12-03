// The payloads the result webview sends back were declared twice, once per page. Two copies of a
// message contract drift: one page gains a field, the other does not notice. This keeps one
// declaration and checks both pages use it.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const shared = read("src/service/result/resultMessages.ts");

// --- the contract lives in one file
{
    for (const name of ["SqlMessage", "NextPageMessage", "ExportMessage", "SaveModifyMessage", "QueryWorkspaceMessage"]) {
        assert.match(shared, new RegExp(`export interface ${name}`), `${name} is declared once`);
    }
    assert.match(shared, /interface NextPageMessage extends SqlMessage/, "the paging message carries the SQL it pages");
    assert.match(shared, /pageNum: number;\s*\n\s*pageSize: number;/, "and the page and its size");
    assert.match(shared, /statements\?: Array<\{ sql: string; values\?: unknown\[\] \}>/, "saveModify takes statements");
}

// --- neither page declares its own copy
{
    for (const file of ["src/service/result/query.ts", "src/service/result/queryWorkspace.ts"]) {
        const source = read(file);
        assert.match(source, /from "\.\/resultMessages"/, `${file} imports the contract`);
        assert.ok(!/^interface SqlMessage/m.test(source), `${file} does not declare SqlMessage`);
        assert.ok(!/^interface NextPageMessage/m.test(source), `${file} does not declare NextPageMessage`);
        assert.ok(!/^interface ExportMessage/m.test(source), `${file} does not declare ExportMessage`);
    }
    assert.ok(!/^interface SaveModifyMessage/m.test(read("src/service/result/query.ts")), "query.ts does not keep its own");
}

// --- the handlers still use the shared types
{
    const query = read("src/service/result/query.ts");
    for (const name of ["SqlMessage", "NextPageMessage", "ExportMessage", "SaveModifyMessage"]) {
        assert.match(query, new RegExp(`\\.on<[^>]*${name}`), `query.ts types a handler with ${name}`);
    }
    const workspace = read("src/service/result/queryWorkspace.ts");
    for (const name of ["SqlMessage", "NextPageMessage", "ExportMessage", "QueryWorkspaceMessage"]) {
        assert.match(workspace, new RegExp(`${name}`), `queryWorkspace.ts uses ${name}`);
    }
}

console.log("resultMessages: one declaration of the webview contract, both pages use it");
