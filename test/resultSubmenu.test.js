const assert = require("node:assert/strict");
const path = require("node:path");
const { createRequire } = require("node:module");
const { root } = require("./testSetup");
const { createDom } = require("./ui/dom");
const { compileSfc } = require("./ui/mount");

async function run() {
    const { document } = createDom();
    const { createApp } = require("vue");
    const file = path.join(root, "src/vue/result/component/Contextmenu/components/Submenu.vue");
    const sfc = { exports: {} };
    new Function("module", "exports", "require", compileSfc(file))(sfc, sfc.exports, createRequire(file));
    const submenu = sfc.exports.default;
    Object.defineProperties(document.documentElement, {
        clientWidth: { value: 800 },
        clientHeight: { value: 600 }
    });

    async function selectChild(x, y, width, expectedLeft, expectedTop) {
        Object.defineProperties(HTMLElement.prototype, {
            offsetWidth: { configurable: true, value: width },
            offsetHeight: { configurable: true, value: 90 }
        });
        let clickCount = 0;
        const items = [{ label: "Filter by", children: [{ label: "LIKE", onClick: () => clickCount++ }] }];
        const app = createApp(submenu, {
            items, position: { x, y, width: 0, height: 0 }, styleConfig: { minWidth: width }, commonClass: {}
        });
        app.component(submenu.name, submenu);
        const container = document.createElement("div");
        app.mount(container);
        await new Promise(resolve => setImmediate(resolve));
        const entry = container.querySelector(".menu_item");
        entry.getBoundingClientRect = () => ({ x, y, width: 150, height: 32 });
        entry.dispatchEvent(new MouseEvent("mouseenter"));
        // Mount, measure on Vue's next tick, and let the resulting style update render.
        await new Promise(resolve => setImmediate(resolve));
        const child = entry.querySelector(".menu");
        const left = parseFloat(child.style.left);
        assert.ok(Number.isFinite(left) && left >= 0 && left + width <= 800, `left=${left}, width=${width}`);
        assert.equal(left, expectedLeft);
        assert.equal(parseFloat(child.style.top), expectedTop);
        child.querySelector(".menu_item").click();
        assert.equal(clickCount, 1);
        app.unmount();
    }

    await selectChild(0, 40, 120, 150, 40);
    await selectChild(650, 570, 120, 530, 510);
    // The menu fits the viewport but neither side of the parent has enough room.
    await selectChild(310, -10, 520, 280, 0);
    const constants = createRequire(file)("../constant");
    assert.equal(typeof constants.SUBMENU_OPEN_TREND_LEFT, "string");
    assert.equal(typeof constants.SUBMENU_OPEN_TREND_RIGHT, "string");
    assert.notEqual(constants.SUBMENU_OPEN_TREND_LEFT, constants.SUBMENU_OPEN_TREND_RIGHT);
    assert.equal(constants.SUBMENU_X_OFFSET, 0);
    assert.equal(constants.SUBMENU_Y_OFFSET, 0);
    console.log("Nested result menus are positioned and selectable.");
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
