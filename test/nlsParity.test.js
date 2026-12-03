// The command titles and setting descriptions in package.json are keys, not text: a key missing
// from package.nls.ru.json silently falls back to English, and a key nobody uses is dead weight.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const pkg = readJson("package.json");
const english = readJson("package.nls.json");
const russian = readJson("package.nls.ru.json");

// every "%key%" the manifest points at
const used = new Set();
const walk = (value) => {
    if (typeof value === "string") {
        const match = /^%(.+)%$/.exec(value);
        if (match) {
            used.add(match[1]);
        }
    } else if (value && typeof value === "object") {
        for (const item of Object.values(value)) {
            walk(item);
        }
    }
};
walk(pkg);

const missingEnglish = [...used].filter((key) => !(key in english));
const missingRussian = [...used].filter((key) => !(key in russian));
const unused = Object.keys(english).filter((key) => !used.has(key));

assert.deepStrictEqual(missingEnglish, [], "every key used by package.json exists in package.nls.json");
assert.deepStrictEqual(missingRussian, [], "and in package.nls.ru.json: a missing one falls back to English without a word");
assert.deepStrictEqual(unused, [], "no dead keys in package.nls.json");
assert.deepStrictEqual(Object.keys(russian).sort(), Object.keys(english).sort(), "the two translations cover the same keys");

// a translated value that is still the English one is not a translation
const identical = Object.keys(english).filter((key) => english[key] === russian[key] && /[A-Za-z]{4,}/.test(english[key]));
assert.deepStrictEqual(identical, [], "no Russian value is a copy of the English one");

// no empty value: a blank label is worse than a fallback
for (const key of Object.keys(english)) {
    assert.ok(english[key].trim().length > 0, `${key}: the English text is empty`);
    assert.ok(russian[key].trim().length > 0, `${key}: the Russian text is empty`);
}

console.log(`nlsParity: ${used.size} keys used by the manifest, all present in English and Russian`);
