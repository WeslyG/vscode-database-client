// A webpack bundle that throws while loading takes the whole extension with it: VS Code
// reports "activating extension failed" and every command disappears. Nothing else in this
// suite loads the bundle, so a module-level failure in vendored code went unnoticed until the
// ftp parser called XRegExp.cache at require time.
//
// The bundle only exists after a build, so this checks it when it is there and says so when
// it is not; `npm run build` produces it.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const bundle = path.resolve(__dirname, "../out/extension.js");

async function test() {
    if (!fs.existsSync(bundle)) {
        console.log("bundleLoad: skipped, out/extension.js is not built");
        return;
    }

    require("./testSetup");
    const extension = require(bundle);

    assert.strictEqual(typeof extension.activate, "function", "the bundle exports activate");
    assert.strictEqual(typeof extension.deactivate, "function", "the bundle exports deactivate");

    console.log("bundleLoad: out/extension.js loads and exports activate/deactivate");
}

test().then(
    () => process.exit(0),
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
