const assert = require("assert");
const { requireTs } = require("./testSetup");

const { Global } = requireTs("src/common/global.ts");
const { TagStore, TAG_COLORS } = requireTs("src/service/tag/tagStore.ts");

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
    };
}

async function run() {
    const context = fakeContext();
    Global.context = context;

    // --- creating a tag stores a name and a color from the palette
    const prod = await TagStore.create("prod");
    assert.strictEqual(prod.name, "prod");
    assert.ok(TAG_COLORS.includes(prod.color), "the color must come from the palette");
    assert.strictEqual(TagStore.all().length, 1);

    // --- the same name is the same tag, and a new color updates it
    const again = await TagStore.create("  PROD  ");
    assert.strictEqual(again.id, prod.id, "names are compared case-insensitively");
    const recolored = await TagStore.create("prod", "charts.red");
    assert.strictEqual(recolored.color, "charts.red");
    assert.strictEqual(TagStore.all().length, 1, "no duplicate tag must be created");

    // --- a second tag gets a different color
    const staging = await TagStore.create("staging");
    assert.notStrictEqual(staging.color, prod.color);

    // --- colors outside the palette fall back instead of storing junk
    await TagStore.update(staging.id, { color: "not-a-color" });
    assert.ok(TAG_COLORS.includes(TagStore.get(staging.id).color));

    // --- renaming, and refusing a name that is taken
    await TagStore.update(staging.id, { name: "stage" });
    assert.strictEqual(TagStore.get(staging.id).name, "stage");
    await TagStore.update(staging.id, { name: "prod" });
    assert.strictEqual(TagStore.get(staging.id).name, "stage", "a taken name must be refused");

    // --- connections may carry names instead of ids (hand-written config.json)
    assert.deepStrictEqual(TagStore.normalizeIds(["prod", staging.id, "nope"]), [prod.id, staging.id]);
    assert.deepStrictEqual(TagStore.normalizeIds(undefined), []);

    // --- resolving keeps the order the connection stored
    assert.deepStrictEqual(TagStore.resolve([staging.id, prod.id]).map((t) => t.name), ["stage", "prod"]);
    assert.deepStrictEqual(TagStore.resolve(["gone"]), []);

    // --- removing a tag detaches it from connections
    await context.globalState.update("dbclient.connections", {
        a: { name: "a", tags: [prod.id, staging.id] },
        b: { name: "b", tags: [staging.id] },
        c: { name: "c" },
    });
    await TagStore.remove(staging.id);
    assert.ok(!TagStore.get(staging.id));
    const connections = context.global.get("dbclient.connections");
    assert.deepStrictEqual(connections.a.tags, [prod.id]);
    assert.deepStrictEqual(connections.b.tags, []);
    assert.strictEqual(connections.c.tags, undefined);

    console.log("tagStore: all assertions passed");
}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
