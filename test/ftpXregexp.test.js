// xregexp 5 dropped the named XRegExp export. The ftp parser read
// require('xregexp').XRegExp || require('xregexp'), which happens to work under plain node
// (lib/index.js assigns module.exports) but not through webpack, which loads the ES module
// entry and hands back { default: XRegExp }: the fallback then returned the namespace and
// the first XRegExp.cache() call threw "XRegExp.cache is not a function" while the bundle
// was loading, taking the whole extension down with it.
const assert = require("assert");
const path = require("path");
const { requireTs } = require("./testSetup");

const xregexp = require(path.resolve(__dirname, "../src/model/ftp/lib/xregexp.js"));
const { resolveXRegExp, exec } = xregexp;

async function test() {
    const fake = { cache: () => "compiled" };

    // CommonJS: module.exports is the object itself
    assert.strictEqual(resolveXRegExp(fake), fake);
    // ES module namespace, which is what webpack produces
    assert.strictEqual(resolveXRegExp({ default: fake }), fake);
    // xregexp 4 style named export
    assert.strictEqual(resolveXRegExp({ XRegExp: fake }), fake);

    // the real module, through whichever shape node gives us, still has the cache helper
    assert.strictEqual(typeof xregexp.XRegExp.cache, "function");

    // xregexp 5 keeps named captures only in .groups; the parser reads them off the match
    const pattern = xregexp.XRegExp.cache("^(?<owner>\\S+) (?<size>\\d+)$");
    const match = exec("owner 42", pattern);
    assert.strictEqual(match.owner, "owner", "named captures are copied onto the match");
    assert.strictEqual(match.size, "42");
    assert.strictEqual(match.groups.owner, "owner", "and the groups object still works");
    assert.strictEqual(exec("nope", pattern), null);

    // and the parser can compile its own patterns with it
    const Parser = requireTs("src/model/ftp/lib/parser.js");
    const folder = Parser.parseListEntry("drwxr-xr-x    2 owner group         4096 Jan 10 12:34 folder");
    assert.strictEqual(folder.name, "folder");
    assert.strictEqual(folder.type, "d");
    const file = Parser.parseListEntry("-rw-r--r--    1 owner group          123 Jan 10 12:34 file.txt");
    assert.strictEqual(file.name, "file.txt");
    assert.strictEqual(file.size, 123);

    console.log("ftpXregexp: the parser finds XRegExp in every module shape");
}

test().then(
    () => process.exit(0),
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
