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
    assert.deepStrictEqual(await provider.getChildren(), []);

    // --- clearing brings the full list back
    await provider.applyFilter("");
    assert.strictEqual((await provider.getChildren()).length, 3);

    console.log("treeFilter: all assertions passed");
}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
