// Which SQL block is highlighted under the cursor.
//
// The rule was one expression inside updateDecoration: the block containing the selection, or the
// next block below it when the cursor is in the whitespace between statements. These are those
// cases, on ranges built with the vscode stub.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root, requireTs, vscodeStub } = require("./testSetup");

const { highlightRangeOf } = requireTs("src/provider/codelen/highlightRange.ts");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const { Range, Position } = vscodeStub;
const line = (startLine, endLine) => new Range(new Position(startLine, 0), new Position(endLine, 80));
const cursor = (lineNumber, character = 3) => new Range(new Position(lineNumber, character), new Position(lineNumber, character));

const blocks = [
    { range: line(0, 4) },   // select ...;
    { range: line(6, 9) },   // update ...;
    { range: line(11, 14) }, // delete ...;
];

// --- a cursor inside a block highlights that block
{
    assert.strictEqual(highlightRangeOf(blocks, cursor(2)), blocks[0].range);
    assert.strictEqual(highlightRangeOf(blocks, cursor(7)), blocks[1].range);
    assert.strictEqual(highlightRangeOf(blocks, cursor(14)), blocks[2].range, "the last line of a block is inside it");
}

// --- a cursor in the empty lines between blocks highlights the next one
{
    assert.strictEqual(highlightRangeOf(blocks, cursor(5)), blocks[1].range, "between the first and the second");
    assert.strictEqual(highlightRangeOf(blocks, cursor(10)), blocks[2].range, "between the second and the third");
}

// --- a selection that covers a block is inside it
{
    const selection = new Range(new Position(6, 0), new Position(8, 5));
    assert.strictEqual(highlightRangeOf(blocks, selection), blocks[1].range);
}

// --- nothing to highlight
{
    assert.strictEqual(highlightRangeOf([], cursor(0)), undefined);
    assert.strictEqual(highlightRangeOf(blocks, cursor(40)), undefined, "below the last block there is nothing to show");
}

// --- the editor asks this module instead of carrying the expression
{
    const creator = read("src/provider/codelen/highlightCreator.ts");
    assert.match(creator, /highlightRangeOf\(SQLParser\.parseBlocks\(document\), textEditor\.selection\)/);
    assert.ok(!/range\.start\.line > textEditor\.selection\.start\.line/.test(creator), "the rule is not inline any more");
    assert.ok(!/if \(!this\) return/.test(creator), "and the dead self-check is gone");
}

console.log("highlightRange: the block under the cursor, the gap between blocks, an empty answer");
