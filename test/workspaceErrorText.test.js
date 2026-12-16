// Drive both mounted pages through the same messages as the extension.
const assert = require("node:assert/strict");
const { requireTs } = require("./testSetup");
const { mount } = require("./vueMount");
const { nextTick } = require("vue");

global.ResizeObserver = window.ResizeObserver;
const bridge = { on() { return this; }, emit() {} };
const literal = "<b>literal</b> & &lt;\nsecond line";
const { resultMessageText } = requireTs("src/service/result/resultMessageText.ts");

async function send(type, content) {
    window.dispatchEvent(new window.MessageEvent("message", { data: { type, content } }));
    await nextTick();
}

async function main() {
    for (const page of ["queryWorkspace", "result"]) {
        const { app, container, vm } = mount(`src/vue/${page}/App.vue`, {}, {
            imports: {
                getVscodeEvent: () => bridge,
                hiddenColumnCount: () => 0,
                selectVisibleFields: () => [],
                EditDialog: { methods: { close() {} }, render() { return null; } },
                util: {},
            },
            globals: { $t: key => key },
        });
        await send("ERROR", { sql: "select 1", message: resultMessageText("ERROR", { message: literal }) });
        const status = () => container.querySelector(".query-workspace__status, .cursor-pointer");
        status().click();
        await nextTick();
        assert.equal(vm.resultDialog, true);
        const dialog = container.querySelector("el-dialog");
        assert.equal(dialog.textContent.includes("<b>literal</b>"), true, page);
        assert.ok(dialog.textContent.includes(literal));
        assert.equal(dialog.querySelector("b"), null);

        if (page === "queryWorkspace") {
            vm.sql = "DELIMITER //";
            vm.runSql();
            await send("MESSAGE", { message: "Delimiter changed.", success: true });
            assert.match(status()?.textContent ?? "", /Success/);
            assert.equal(status().classList.contains("error"), false);
            assert.equal(vm.sql, "DELIMITER //");
            assert.equal(vm.loading, false);
        }
        app.unmount();
    }
    console.log("workspaceErrorText: literal errors on both pages and delimiter acknowledgement");
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
