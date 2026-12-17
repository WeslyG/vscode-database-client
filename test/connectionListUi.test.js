// Level 2 of the UI test plan: the real App.vue, mounted in a real DOM, driven by clicks
// and keys. Everything here is what a person would do with the panel.
const assert = require("assert");
const { createDom } = require("./ui/dom.js");
const { mount } = require("./ui/mount.js");

const dom = createDom();
const { window, document } = dom;

const rows = [
    {
        uid: "c1",
        label: "alpha-sqlite",
        description: "10.0.0.1:3306",
        collapsible: true,
        expanded: false,
        iconSrc: "sqlite.svg",
        tags: [{ name: "prod", color: "charts.red" }],
        clickCommand: "dbclient.connection.open",
    },
    {
        uid: "g1",
        label: "Table",
        description: "",
        collapsible: true,
        expanded: false,
        icon: "table",
    },
    {
        uid: "t1",
        label: "demo",
        description: "Rows 4",
        collapsible: true,
        expanded: false,
        clickCommand: "dbclient.table.find",
    },
    {
        uid: "d1",
        label: "shop",
        description: "",
        collapsible: true,
        expanded: false,
        clickCommand: "dbclient.query.switch",
    },
];

const labels = { filter: "Filter connections", empty: "No connections yet", noMatch: "Nothing matches" };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function rowElements(container) {
    return [...container.querySelectorAll(".row")];
}

function rowByLabel(container, label) {
    return rowElements(container).find((element) => element.querySelector(".row__label")?.textContent === label);
}

function click(element) {
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
}

function keydown(element, key, extra = {}) {
    element.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
}

async function run() {
    const container = document.createElement("div");
    document.body.appendChild(container);

    const ui = await mount("src/vue/list/App.vue", container);

    // 1. the panel announces itself
    assert.deepStrictEqual(ui.messages("ready").length, 1, "mounting asks the extension for data");

    await ui.receive({ type: "state", sort: "name", filter: "", labels });
    await ui.receive({ type: "rows", rows });

    // 2. rows are drawn
    assert.strictEqual(rowElements(container).length, 4, "every row is rendered");
    assert.strictEqual(rowByLabel(container, "demo").querySelector(".row__description").textContent, "Rows 4");

    // 12. tags only where the extension put them
    assert.strictEqual(container.querySelectorAll(".tag").length, 1, "one chip, on the connection");
    assert.ok(rowByLabel(container, "alpha-sqlite").querySelector(".tag"));

    // 3. clicking a connection runs its command and selects exactly one row
    click(rowByLabel(container, "alpha-sqlite"));
    await ui.tick();
    assert.deepStrictEqual(
        ui.last("run"),
        { type: "run", command: "dbclient.connection.open", uid: "c1" },
        "a click runs the node's own command"
    );
    assert.strictEqual(container.querySelectorAll(".row--active").length, 1, "one row is selected, not all of them");
    assert.ok(rowByLabel(container, "alpha-sqlite").classList.contains("row--active"));

    // 4. clicking a table opens its data, it does not merely expand
    click(rowByLabel(container, "demo"));
    await ui.tick();
    assert.strictEqual(ui.last("run").command, "dbclient.table.find", "a table click opens the table");
    assert.strictEqual(ui.messages("expand").length, 0, "and does not expand it instead");
    assert.strictEqual(container.querySelectorAll(".row--active").length, 1, "still one selected row");

    // 6. a database opens a query page
    click(rowByLabel(container, "shop"));
    await ui.tick();
    assert.strictEqual(ui.last("run").command, "dbclient.query.switch");

    // 5/7. the twisty is the expand affordance; a group without a command toggles
    click(rowByLabel(container, "Table").querySelector(".row__twisty"));
    await ui.tick();
    assert.deepStrictEqual(ui.last("expand"), { type: "expand", uid: "g1" }, "the chevron expands");
    assert.strictEqual(ui.last("run").command, "dbclient.query.switch", "and does not run anything");

    // 20. children arrive under their parent, one level deeper
    await ui.receive({
        type: "children",
        uid: "g1",
        rows: [{ uid: "t1", label: "demo", description: "", collapsible: true, expanded: false, clickCommand: "dbclient.table.find" }],
    });
    const child = rowByLabel(container, "demo");
    assert.ok(child, "children are rendered");
    assert.match(child.getAttribute("style") || "", /padding-left: 16px/, "and indented one level");

    // 8. collapsing asks the extension to forget the expansion
    click(rowByLabel(container, "Table").querySelector(".row__twisty"));
    await ui.tick();
    assert.deepStrictEqual(ui.last("collapse"), { type: "collapse", uid: "g1" });

    // 9/10. the filter is debounced and clears on Escape
    const input = container.querySelector(".search__input");
    input.value = "shop";
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    assert.strictEqual(ui.messages("filter").length, 0, "typing alone does not hit the extension");
    await sleep(160);
    assert.deepStrictEqual(ui.last("filter"), { type: "filter", text: "shop" }, "the debounce sends one message");
    keydown(input, "Escape");
    await ui.tick();
    assert.strictEqual(input.value, "", "Escape clears the box");
    assert.deepStrictEqual(ui.last("filter"), { type: "filter", text: "" });

    // 11. sort buttons
    const sortButtons = [...container.querySelectorAll(".sort__button")];
    assert.strictEqual(sortButtons.length, 3);
    click(sortButtons[2]);
    await ui.tick();
    assert.deepStrictEqual(ui.last("sort"), { type: "sort", mode: "recent" });
    assert.ok(sortButtons[2].classList.contains("sort__button--active"), "the chosen mode is marked");
    assert.ok(!sortButtons[0].classList.contains("sort__button--active"));

    // 13/14/15. context menu
    rowByLabel(container, "demo").dispatchEvent(
        new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 40 })
    );
    await ui.tick();
    assert.deepStrictEqual(ui.last("menu"), { type: "menu", uid: "t1", x: 30, y: 40 }, "right click asks for the menu");
    await ui.receive({
        type: "menu",
        uid: "t1",
        x: 30,
        y: 40,
        items: [
            { command: "dbclient.table.find", title: "Show Table Data", group: "1_mysql@1", icon: "table" },
            { command: "dbclient.name.copy", title: "Copy Name", group: "2_mysql@1" },
            { command: "dbclient.refresh", title: "Refresh", group: "3_mysql@1", icon: "refresh" },
        ],
    });
    const menu = container.querySelector(".menu");
    assert.ok(menu, "the menu is drawn");
    assert.strictEqual(menu.querySelectorAll(".menu__item").length, 3);
    assert.strictEqual(menu.querySelectorAll(".menu__separator").length, 2, "groups are separated");
    assert.match(menu.textContent, /Show Table Data/);
    click(menu.querySelectorAll(".menu__item")[0]);
    await ui.tick();
    assert.deepStrictEqual(ui.last("run"), { type: "run", command: "dbclient.table.find", uid: "t1" });
    assert.ok(!container.querySelector(".menu"), "the menu closes after a command");

    // 16. a click elsewhere closes it
    rowByLabel(container, "demo").dispatchEvent(
        new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
    );
    await ui.receive({ type: "menu", uid: "t1", x: 10, y: 10, items: [{ command: "dbclient.refresh", title: "Refresh", group: "g" }] });
    assert.ok(container.querySelector(".menu"));
    // a press outside closes it; a click is not used because control-click sends one for the
    // same press that opened the menu
    container.querySelector(".rows").dispatchEvent(
        new window.MouseEvent("mousedown", { bubbles: true, cancelable: true })
    );
    await ui.tick();
    assert.ok(!container.querySelector(".menu"), "pressing outside closes the menu");

    // 17/18/19. keyboard
    click(rowByLabel(container, "alpha-sqlite"));
    const list = container.querySelector(".rows");
    keydown(list, "ArrowDown");
    await ui.tick();
    assert.ok(rowByLabel(container, "Table").classList.contains("row--active"), "down moves the selection");
    keydown(list, "ArrowDown");
    await ui.tick();
    assert.ok(rowByLabel(container, "demo").classList.contains("row--active"));
    const beforeEnter = ui.messages("run").length;
    keydown(list, "Enter");
    await ui.tick();
    assert.strictEqual(ui.messages("run").length, beforeEnter + 1, "Enter runs the selected row");
    assert.strictEqual(ui.last("run").command, "dbclient.table.find");
    keydown(list, "ArrowUp");
    await ui.tick();
    assert.ok(rowByLabel(container, "Table").classList.contains("row--active"), "up moves back");
    keydown(list, "ArrowRight");
    await ui.tick();
    assert.deepStrictEqual(ui.last("expand"), { type: "expand", uid: "g1" }, "right expands");
    keydown(list, "ArrowLeft");
    await ui.tick();
    assert.deepStrictEqual(ui.last("collapse"), { type: "collapse", uid: "g1" }, "left collapses");

    // 21. an error from the extension does not break the panel
    await ui.receive({ type: "error", message: "unknown node" });
    await ui.tick();
    assert.strictEqual(rowElements(container).length, 4, "the list survives an error");

    // 22. nothing found: the extension sends one info row, and an empty list says so
    await ui.receive({ type: "state", sort: "name", filter: "zzz", labels });
    await ui.receive({ type: "rows", rows: [{ uid: "i1", label: 'Nothing matches "zzz".', collapsible: false, expanded: false }] });
    assert.match(container.querySelector(".row__label")?.textContent || "", /Nothing matches/, "the info row explains itself");
    await ui.receive({ type: "rows", rows: [] });
    assert.match(container.querySelector(".empty")?.textContent || "", /Nothing matches "zzz"/, "an empty list says why it is empty");

    // 23. a refresh keeps the open branches: the extension re-pushes the whole root after
    // every action, and replacing the rows outright used to drop their children, so the tree
    // collapsed and jumped back to the top each time something happened
    await ui.receive({ type: "rows", rows });
    await ui.receive({ type: "children", uid: "g1", rows: [{ uid: "t1", label: "demo", description: "", collapsible: false, expanded: false }] });
    await ui.tick();
    assert.ok(rowByLabel(container, "demo"), "the branch is open to begin with");
    await ui.receive({ type: "rows", rows: rows.map((row) => ({ ...row, description: row.description })) });
    await ui.tick();
    assert.ok(rowByLabel(container, "demo"), "a re-pushed root keeps the loaded branch");

    // A restored query arrives in a separate children message for every level.
    const branch = uid => ({ uid, label: uid, collapsible: true, expanded: true });
    await ui.receive({ type: "rows", rows: [branch("pg")] });
    await ui.receive({ type: "children", uid: "pg", rows: [branch("airdb"), branch("missing")] });
    await ui.receive({ type: "children", uid: "airdb", rows: [branch("a:b")] });
    await ui.receive({ type: "children", uid: "a:b", rows: [branch("Query")] });
    await ui.receive({ type: "children", uid: "Query", rows: [{ uid: "draft", label: "report" }] });
    assert.ok(rowByLabel(container, "airdb").querySelector(".codicon-chevron-down"));
    assert.ok(rowByLabel(container, "report"), "an expanded catalog must show its restored saved query");

    // A persisted expansion with no listing must fetch on the first click.
    const missing = rowByLabel(container, "missing");
    assert.ok(missing.querySelector(".codicon-chevron-right"), "an unlisted branch has no visible children");
    click(missing);
    await ui.tick();
    assert.deepStrictEqual(ui.last("expand"), { type: "expand", uid: "missing" });
    click(rowByLabel(container, "missing"));
    await ui.tick();
    await ui.receive({ type: "children", uid: "missing", rows: [branch("late")] });
    assert.ok(!rowByLabel(container, "late"), "a late reply cannot undo the user's collapse");

    ui.app.unmount();
    dom.restore();
    console.log("connectionListUi: selection, clicks, twisty, filter, sort, menu and keyboard behave");
}

run().then(
    () => process.exit(0),
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
