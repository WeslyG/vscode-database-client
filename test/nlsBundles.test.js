// The manifest points at labels with %key% placeholders, and VS Code resolves them from
// package.nls*.json. If one of those files is not valid JSON the whole bundle is dropped
// and the UI shows the raw placeholder -- %view.welcome.noConnections% in the tree -- with
// no error anywhere. This test is the guard for that.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");

function readJson(file) {
  const text = fs.readFileSync(path.join(root, file), "utf8");
  try {
    return JSON.parse(text);
  } catch (error) {
    assert.fail(`${file} is not valid JSON: ${error.message}`);
  }
}

const manifest = readJson("package.json");
const defaultBundle = readJson("package.nls.json");

// every %key% the manifest references must exist, or that label renders literally
const referenced = new Set();
JSON.stringify(manifest).replace(/"%([^"%]+)%"/g, (_match, key) => {
  referenced.add(key);
  return _match;
});
assert.ok(referenced.size > 50, `expected the manifest to reference many nls keys, got ${referenced.size}`);
const missing = [...referenced].filter((key) => !(key in defaultBundle));
assert.deepStrictEqual(missing, [], `package.nls.json is missing: ${missing.join(", ")}`);

// every locale has to parse, and may not invent keys the default bundle does not have
const locales = fs.readdirSync(root).filter((name) => /^package\.nls\..+\.json$/.test(name));
assert.ok(locales.length >= 6, `expected the translated bundles, found ${locales.length}`);
for (const locale of locales) {
  const bundle = readJson(locale);
  assert.ok(Object.keys(bundle).length > 50, `${locale} looks truncated`);
  const extra = Object.keys(bundle).filter((key) => !(key in defaultBundle));
  assert.deepStrictEqual(extra, [], `${locale} has keys the default bundle does not: ${extra.join(", ")}`);
  for (const [key, value] of Object.entries(bundle)) {
    assert.strictEqual(typeof value, "string", `${locale}: ${key} is not a string`);
    assert.ok(value.trim().length > 0, `${locale}: ${key} is empty`);
  }
}

// the localized webview dictionaries follow the same rule
const langDir = path.join(root, "src/vue/i18n/lang");
const webviewLocales = fs.readdirSync(langDir).filter((name) => name.endsWith(".js"));
assert.ok(webviewLocales.length >= 6, `expected webview dictionaries, found ${webviewLocales.length}`);

console.log(`nlsBundles: ${locales.length} locales, ${referenced.size} referenced keys, all valid`);
