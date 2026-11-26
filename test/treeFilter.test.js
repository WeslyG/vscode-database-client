const assert = require("assert");
const { requireTs } = require("./testSetup");

const { Global } = requireTs("src/common/global.ts");
const { DbTreeDataProvider } = requireTs("src/provider/treeDataProvider.ts");
const { TagStore } = requireTs("src/service/tag/tagStore.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");

function fakeContext() {
    const global = new Map();
    return {
        globalState: {
            get: (key, fallback) => (global.has(key) ? JSON.parse(JSON.stringify(global.get(key))) : fallback),
            update: async (key, value) => {
                global.set(key, JSON.parse(JSON.stringify(value)));
            },
        },
        workspaceState: { get: (_k, d) => d, update: async () => {} },
        global,
        subscriptions: [],
    };
}

async function run() {
    const context = fakeContext();
    Global.context = context;
    DatabaseCache.initCache();

    const prod = await TagStore.create("prod");
    const staging = await TagStore.create("staging");

    await context.globalState.update("dbclient.connections", {
        a: { name: "shop-mongo", host: "10.0.0.5", port: "27017", dbType: "MongoDB", tags: [prod.id] },
        b: { name: "shop-mysql", host: "127.0.0.1", port: "3306", dbType: "MySQL", tags: [staging.id] },
        c: { name: "analytics", host: "db.internal", port: "5432", dbType: "PostgreSQL" },
    });

    const provider = new DbTreeDataProvider(context, "dbclient.connections");
    provider.attachTreeView({ description: undefined });

    // --- no filter shows everything
    assert.strictEqual((await provider.getChildren()).length, 3);

    // --- by name
    await provider.applyFilter("shop");
    assert.deepStrictEqual((await provider.getChildren()).map((n) => n.name), ["shop-mongo", "shop-mysql"]);
    assert.strictEqual(provider.currentFilter, "shop");

    // --- by tag name
    await provider.applyFilter("prod");
    assert.deepStrictEqual((await provider.getChildren()).map((n) => n.name), ["shop-mongo"]);

    // --- by host and by database type
    await provider.applyFilter("127.0.0.1");
    assert.deepStrictEqual((await provider.getChildren()).map((n) => n.name), ["shop-mysql"]);
    await provider.applyFilter("postgre");
    assert.deepStrictEqual((await provider.getChildren()).map((n) => n.name), ["analytics"]);

    // --- case does not matter, and no match is an empty list rather than everything
    await provider.applyFilter("SHOP-MONGO");
    assert.deepStrictEqual((await provider.getChildren()).map((n) => n.name), ["shop-mongo"]);
    await provider.applyFilter("nothing-matches-this");
    // an empty result explains itself instead of leaving a blank panel
    const empty = await provider.getChildren();
    assert.strictEqual(empty.length, 1);
    assert.ok(String(empty[0].label).includes("nothing-matches-this"), `unexpected label: ${empty[0].label}`);

    // --- clearing brings the full list back
    await provider.applyFilter("");
    assert.strictEqual((await provider.getChildren()).length, 3);

    // --- sorting: name is the default and is alphabetical
    let names = (await provider.getChildren()).map((n) => n.name);
    assert.deepStrictEqual(names, ["analytics", "shop-mongo", "shop-mysql"]);

    // --- by database type, then by name inside a type
    await DbTreeDataProvider.setSortMode("type");
    names = (await provider.getChildren()).map((n) => `${n.dbType}:${n.name}`);
    assert.deepStrictEqual(names, ["MongoDB:shop-mongo", "MySQL:shop-mysql", "PostgreSQL:analytics"]);

    // --- by last use, newest first, unused connections last
    await context.globalState.update("dbclient.connections", {
        a: { name: "shop-mongo", host: "10.0.0.5", dbType: "MongoDB", tags: [prod.id], lastUsedAt: 1000 },
        b: { name: "shop-mysql", host: "127.0.0.1", dbType: "MySQL", tags: [staging.id], lastUsedAt: 3000 },
        c: { name: "analytics", host: "db.internal", dbType: "PostgreSQL" },
    });
    await DbTreeDataProvider.setSortMode("recent");
    names = (await provider.getChildren()).map((n) => n.name);
    assert.deepStrictEqual(names, ["shop-mysql", "shop-mongo", "analytics"]);

    // --- an unknown stored value falls back to the name sort
    await context.globalState.update("dbclient.sort", "bogus");
    assert.strictEqual(DbTreeDataProvider.sortMode(), "name");
    await DbTreeDataProvider.setSortMode("name");

    console.log("treeFilter: all assertions passed");
}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
