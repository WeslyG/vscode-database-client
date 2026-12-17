// The webview dictionaries are the only place the UI text lives, and nothing checked them: a key
// that is not in the English dictionary is printed as the key itself, which is how 'dashBoard'
// and 'Design.Column.NullValue' used to reach the screen.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const walk = (dir, accept, found = []) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const relative = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(relative, accept, found);
        } else if (accept(entry.name)) {
            found.push(relative);
        }
    }
    return found;
};

// --- the dictionaries, read as a plain list of keys (they are hand-written object literals)
const dictionaryKeys = (file) => new Set([...read(file).matchAll(/^\s*'([^']+)'\s*:/gm)].map((match) => match[1]));
const mainDictionaries = walk("src/vue/i18n/lang", (name) => name.endsWith(".js")).map((file) => ({ lang: path.basename(file, ".js"), keys: dictionaryKeys(file) }));
const resultDictionaries = walk("src/vue/result/i18n/lang", (name) => name.endsWith(".js")).map((file) => ({ lang: path.basename(file, ".js"), keys: dictionaryKeys(file) }));
const englishOf = (dictionaries) => dictionaries.find((entry) => entry.lang === "en").keys;

// --- every key the code asks for
const vueFiles = walk("src/vue", (name) => /\.(vue|js)$/.test(name)).filter((file) => !file.includes("i18n/lang"));
const resultSet = (file) => file.startsWith(path.join("src/vue", "result")) || file.startsWith(path.join("src/vue", "queryWorkspace"));
const used = { main: new Map(), result: new Map() };
for (const file of vueFiles) {
    const set = resultSet(file) ? "result" : "main";
    for (const match of read(file).matchAll(/\$t\(\s*['"]([^'"]+)['"]/g)) {
        if (!used[set].has(match[1])) {
            used[set].set(match[1], new Set());
        }
        used[set].get(match[1]).add(file);
    }
}
assert.ok(used.main.size > 50, `the main webview asks for keys (${used.main.size})`);
assert.ok(used.result.size > 20, `the result webview asks for keys (${used.result.size})`);

// A key that reads as English can be left out of the dictionary: vue-i18n prints the key, which is
// the text. A key with dots or camelCase cannot - it is an identifier, and the identifier is what
// the user would see.
const readableAsText = (key) => !key.includes("{")
    && (/\s/.test(key) || (!key.includes(".") && !/^[a-z]+[A-Z]/.test(key)));
for (const [set, keys] of Object.entries(used)) {
    const english = englishOf(set === "main" ? mainDictionaries : resultDictionaries);
    const missing = [...keys.keys()].filter((key) => !readableAsText(key) && !english.has(key));
    assert.deepStrictEqual(missing, [], `${set}: an identifier key without English text is printed as is: ${missing.join(", ")}`);
}

// --- a key may not be a typo: the dictionaries are searched by the exact string, so a misspelled
// key is a misspelled sentence on screen, in every language that does not happen to override it
const misspellings = [/Incrment/, /Qnique/, /will lost/, /doucment/, /sucess/, /occured/];
for (const dictionaries of [mainDictionaries, resultDictionaries]) {
    for (const { lang, keys } of dictionaries) {
        for (const key of keys) {
            for (const pattern of misspellings) {
                assert.doesNotMatch(key, pattern, `${lang}: the key "${key}" contains a misspelling`);
            }
        }
    }
}

// --- the language VS Code reports is mapped onto the dictionaries that exist, and anything else
// falls back to English instead of a locale without messages
{
    const source = read(path.join("src/vue", "i18n", "locale.js"))
        .replace(/^export default .*$/gm, "")
        .replace(/^export /gm, "");
    const { resolveLocale, SUPPORTED_LOCALES } = new Function(`${source}; return { resolveLocale, SUPPORTED_LOCALES };`)();
    assert.deepStrictEqual([...SUPPORTED_LOCALES].sort(), ["ar", "en", "fr", "ja", "ko", "ru", "zh"], "the supported set matches the dictionaries");
    assert.strictEqual(resolveLocale("zh-cn"), "zh", "a regional variant maps to its language");
    assert.strictEqual(resolveLocale("zh-tw"), "zh");
    assert.strictEqual(resolveLocale("ru"), "ru");
    assert.strictEqual(resolveLocale("pt-br"), "en", "a language without a dictionary falls back to English");
    assert.strictEqual(resolveLocale(""), "en");
    assert.strictEqual(resolveLocale(undefined), "en");
    for (const language of SUPPORTED_LOCALES) {
        assert.ok(mainDictionaries.some((entry) => entry.lang === language), `src/vue/i18n/lang/${language}.js exists`);
    }

    // The component receives an unwrapped string, while the global composer exposes a ref.
    for (const file of ["src/vue/App.vue", "src/vue/result/App.vue", "src/vue/queryWorkspace/App.vue"]) {
        const app = require("vue").createApp({});
        const i18n = require("vue-i18n").createI18n({ legacy: false, globalInjection: true, locale: "en" });
        app.use(i18n);
        const handler = read(file).match(/\.on\("syncState",\s*(\(state\)\s*=>\s*\{[^}]*\})\)/);
        assert.ok(handler, file + " listens for syncState");
        const syncState = new Function("resolveLocale", '"use strict"; return ' + handler[1])
            .call(app.config.globalProperties, resolveLocale);
        syncState({ lang: "ru-RU" });
        assert.strictEqual(i18n.global.locale.value, "ru", file + " applies the editor locale");
        syncState({ lang: "pt-BR" });
        assert.strictEqual(i18n.global.locale.value, "en", file + " restores the fallback");
    }
}

// --- both instances declare the fallback explicitly: without it a missing key in a translated
// locale prints the key
for (const file of ["src/vue/i18n/index.js", "src/vue/result/i18n/index.js"]) {
    assert.match(read(file), /fallbackLocale:\s*'en'/, `${file}: falls back to English`);
}

console.log(`webviewI18n: ${used.main.size + used.result.size} keys used, every identifier key has English text, no misspelled key, locales map onto real dictionaries`);
