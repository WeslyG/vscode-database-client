<template>
  <div class="list">
    <div class="search">
      <div class="search__box">
        <i class="codicon codicon-search search__icon"></i>
        <input
          ref="input"
          class="search__input"
          type="search"
          :placeholder="labels.filter"
          :value="filter"
          spellcheck="false"
          autocomplete="off"
          @input="onFilterInput"
          @keydown.esc.stop="clearFilter"
        />
        <button
          class="search__clear"
          :class="{ 'search__clear--shown': filter.length > 0 }"
          type="button"
          :title="'Clear'"
          @click="clearFilter"
        >
          <i class="codicon codicon-close"></i>
        </button>
      </div>
      <div class="sort">
        <button
          v-for="mode in sortModes"
          :key="mode.id"
          class="sort__button"
          :class="{ 'sort__button--active': sort === mode.id }"
          type="button"
          :title="mode.title"
          @click="setSort(mode.id)"
        >
          <i class="codicon" :class="'codicon-' + mode.icon"></i>
        </button>
      </div>
    </div>

    <div
      ref="rows"
      class="rows"
      tabindex="0"
      @keydown="onKeydown"
    >
      <template v-for="row in visible" :key="row.uid">
        <div
          class="row"
          :class="{
            'row--active': row.uid === activeUid,
            'row--inactive': row.disabled,
            'row--offline': row.offline,
          }"
          :style="{ paddingLeft: 4 + row.depth * 12 + 'px' }"
          :title="row.tooltip || ''"
          @click="onRowClick(row, $event)"
          @dblclick="onRowDoubleClick(row)"
          @contextmenu.prevent.stop="openMenu(row, $event)"
        >
          <span
            class="row__twisty"
            :class="{ 'row__twisty--hidden': !row.collapsible }"
            @click.stop="toggle(row)"
          >
            <i
              class="codicon"
              :class="isExpanded(row) ? 'codicon-chevron-down' : 'codicon-chevron-right'"
            ></i>
          </span>
          <span class="row__icon">
            <img v-if="row.iconSrc" class="row__img" :src="row.iconSrc" alt="" />
            <i v-else class="codicon" :class="'codicon-' + (row.icon || 'circle-outline')"></i>
          </span>
          <span class="row__label" :class="{ 'row__label--group': row.collapsible }">{{ row.label }}</span>
          <span v-if="row.tags && row.tags.length" class="row__tags">
            <span
              v-for="tag in row.tags"
              :key="tag.name"
              class="tag"
              :style="{ background: tagColor(tag.color) }"
              :title="tag.name"
            >{{ tag.name }}</span>
          </span>
          <span v-if="row.busy" class="row__busy"><i class="codicon codicon-loading codicon-modifier-spin"></i></span>
          <span v-if="row.offline && row.offlineBadge" class="row__offline" title="Not reachable. Click to try again.">
            <i class="codicon codicon-debug-disconnect"></i> offline
          </span>
          <span class="row__description">{{ row.description }}</span>
        </div>
      </template>
      <div v-if="!visible.length" class="empty">{{ emptyText }}</div>
      <div v-if="failure" class="empty empty--failure">{{ failure }}</div>
    </div>

    <div
      v-if="menu.visible"
      class="menu"
      :style="{ left: menu.x + 'px', top: menu.y + 'px' }"
      @click.stop
    >
      <template v-for="(item, index) in menu.items" :key="index">
        <div v-if="item.separator" class="menu__separator"></div>
        <div v-else class="menu__item" @click="runMenu(item)">
          <span class="menu__icon">
            <i v-if="item.icon" class="codicon" :class="'codicon-' + iconName(item.icon)"></i>
          </span>
          <span>{{ item.title }}</span>
        </div>
      </template>
    </div>
  </div>
</template>

<script>
const vscode = acquireVsCodeApi();

export default {
  data() {
    return {
      filter: "",
      sort: "name",
      labels: { filter: "Filter connections", empty: "No connections yet", noMatch: "Nothing matches" },
      sortModes: [
        { id: "name", icon: "sort-precedence", title: "Sort by name" },
        { id: "type", icon: "symbol-namespace", title: "Sort by type" },
        { id: "recent", icon: "history", title: "Sort by last use" },
      ],
      /** root rows, each with a children array filled on expand */
      rows: [],
      /** menu items per context value, sent with the state so a right click never waits */
      menus: {},
      expanded: {},
      loading: {},
      activeUid: null,
      /** why the list is empty, when it is empty because something failed */
      failure: "",
      menu: { visible: false, x: 0, y: 0, uid: null, items: [] },
      /** when the open menu appeared, so the gesture that opened it cannot close it */
      menuOpenedAt: 0,
      pendingMenu: null,
    };
  },
  computed: {
    visible() {
      const flat = [];
      const walk = (nodes, depth) => {
        for (const node of nodes) {
          flat.push({ ...node, depth, busy: !!this.loading[node.uid] });
          if (node.collapsible && this.isExpanded(node) && node.children) {
            walk(node.children, depth + 1);
          }
        }
      };
      walk(this.rows, 0);
      return flat;
    },
    emptyText() {
      if (this.failure) {
        return "";
      }
      if (this.filter) {
        return `${this.labels.noMatch} "${this.filter}"`;
      }
      return this.labels.empty;
    },
  },
  mounted() {
    window.addEventListener("message", this.onMessage);
    // mousedown, not click: a press anywhere else should dismiss the menu at once, and the
    // press that opened it must not count
    document.addEventListener("mousedown", this.onDocumentMouseDown, true);
    document.addEventListener("contextmenu", this.onDocumentContextMenu, true);
    document.addEventListener("keydown", this.onGlobalKey);
    vscode.postMessage({ type: "ready" });
  },
  beforeUnmount() {
    window.removeEventListener("message", this.onMessage);
    document.removeEventListener("mousedown", this.onDocumentMouseDown, true);
    document.removeEventListener("contextmenu", this.onDocumentContextMenu, true);
    document.removeEventListener("keydown", this.onGlobalKey);
  },
  methods: {
    post(message) {
      vscode.postMessage(message);
    },
    onMessage(event) {
      const message = event.data;
      if (!message) {
        return;
      }
      switch (message.type) {
        case "state":
          this.filter = message.filter || "";
          this.sort = message.sort || "name";
          if (message.labels) {
            this.labels = message.labels;
          }
          if (message.menus) {
            this.menus = message.menus;
          }
          return;
        case "rows": {
          this.failure = "";
          // Keep the branches that are already loaded. The extension re-pushes the whole
          // root after every action, and replacing the rows outright dropped their children:
          // the tree collapsed and scrolled back to the top each time. Rows are matched by
          // uid, so the children of a row that is still there survive the refresh.
          const remember = (nodes) => {
            for (const node of nodes || []) {
              // the extension's answer is the truth unless this panel has already moved on
              if (this.expanded[node.uid] === undefined) {
                this.expanded[node.uid] = !!node.expanded;
              }
              if (node.children) remember(node.children);
            }
          };
          remember(message.rows);
          const loaded = new Map();
          const collect = (nodes) => {
            for (const node of nodes) {
              loaded.set(node.uid, node.children);
              if (node.children) collect(node.children);
            }
          };
          collect(this.rows || []);
          const merge = (nodes) =>
            (nodes || []).map((node) => {
              const children = loaded.get(node.uid);
              return children && children.length ? { ...node, children } : node;
            });
          this.rows = merge(message.rows);
          return;
        }
        case "children": {
          const node = this.findNode(message.uid);
          const answersOurExpand = !!this.loading[message.uid];
          if (node) {
            node.children = message.rows || [];
            if (answersOurExpand) {
              this.expanded[message.uid] = true;
            }
          }
          delete this.loading[message.uid];
          return;
        }
        case "menu":
          this.showMenu(message);
          return;
        case "error":
          // an empty list with no reason is the worst thing this panel can show
          this.loading = {};
          this.failure = message.message || "The connection list could not be loaded.";
          return;
        default:
          return;
      }
    },
    findNode(uid) {
      const walk = (nodes) => {
        for (const node of nodes) {
          if (node.uid === uid) {
            return node;
          }
          if (node.children) {
            const hit = walk(node.children);
            if (hit) {
              return hit;
            }
          }
        }
        return null;
      };
      return walk(this.rows);
    },
    onFilterInput(event) {
      this.filter = event.target.value;
      clearTimeout(this.filterTimer);
      this.filterTimer = setTimeout(() => this.post({ type: "filter", text: this.filter }), 120);
    },
    clearFilter() {
      if (!this.filter) {
        return;
      }
      this.filter = "";
      clearTimeout(this.filterTimer);
      this.post({ type: "filter", text: "" });
    },
    setSort(mode) {
      if (this.sort === mode) {
        return;
      }
      this.sort = mode;
      this.post({ type: "sort", mode });
    },
    tagColor(color) {
      // theme colours reach webviews as CSS variables: charts.red -> --vscode-charts-red
      if (!color) {
        return "var(--vscode-badge-background)";
      }
      return `var(--vscode-${String(color).replace(/\./g, "-")})`;
    },
    iconName(icon) {
      return String(icon).replace(/^\$\(|\)$/g, "");
    },
    // A restored child may arrive after the root. Use the same state for
    // drawing the arrow, walking the tree and handling the first click.
    isExpanded(row) {
      const expanded = this.expanded[row.uid] ?? row.expanded;
      return !!expanded && !!(row.children || this.loading[row.uid]);
    },
    onRowClick(row) {
      this.activeUid = row.uid;
      if (row.clickCommand) {
        this.post({ type: "run", command: row.clickCommand, uid: row.uid });
        return;
      }
      if (row.collapsible) {
        this.toggle(row);
        return;
      }
      this.post({ type: "open", uid: row.uid });
    },
    onRowDoubleClick() {
      // a single click already does the useful thing; a double click must not repeat it
    },
    toggle(row) {
      if (this.isExpanded(row)) {
        this.expanded[row.uid] = false;
        // a listing already on its way must not reopen what was just closed
        delete this.loading[row.uid];
        this.post({ type: "collapse", uid: row.uid });
        return;
      }
      // the arrow turns now: waiting for the listing made a slow share look like a dead click,
      // and a branch that never answered never turned at all
      this.expanded[row.uid] = true;
      if (row.children) {
        return;
      }
      this.loading[row.uid] = true;
      this.post({ type: "expand", uid: row.uid });
    },
    openMenu(row, event) {
      this.activeUid = row.uid;
      this.menuOpenedAt = Date.now();
      const items = this.menus[row.contextValue];
      if (items && items.length) {
        this.showMenuAt(items, { uid: row.uid, x: event.clientX, y: event.clientY });
        return;
      }
      this.pendingMenu = { uid: row.uid, x: event.clientX, y: event.clientY };
      this.post({ type: "menu", uid: row.uid, x: event.clientX, y: event.clientY });
    },
    showMenu(message) {
      const pending = this.pendingMenu;
      if (!pending || pending.uid !== message.uid) {
        return;
      }
      this.pendingMenu = null;
      this.showMenuAt(message.items || [], pending);
    },
    showMenuAt(entries, pending) {
      if (!entries || !entries.length) {
        // an empty menu draws as a blank strip, which looks broken
        return;
      }
      const items = [];
      let lastGroup = null;
      for (const item of entries) {
        const group = String(item.group || "").replace(/@.*$/, "");
        if (lastGroup !== null && group !== lastGroup) {
          items.push({ separator: true });
        }
        lastGroup = group;
        items.push(item);
      }
      // keep the menu inside the panel
      const width = 220;
      const x = Math.min(pending.x, Math.max(0, window.innerWidth - width));
      const y = Math.min(pending.y, Math.max(0, window.innerHeight - Math.min(items.length * 24 + 8, 320)));
      this.menu = { visible: true, x, y, uid: pending.uid, items };
    },
    /**
     * Dismisses the menu on a press outside it.
     *
     * Not on click: control-click on macOS sends contextmenu and then click for one press, and
     * the menu is shown during contextmenu, so that click arrived after the menu was open and
     * closed it at once. The press that opens the menu happens before it exists, so mousedown
     * is safe; a press inside the menu is the user picking an item and is left alone.
     */
    onDocumentMouseDown(event) {
      if (!this.menu.visible) {
        return;
      }
      if (event.target && event.target.closest && event.target.closest(".menu")) {
        return;
      }
      this.closeMenu();
    },
    onDocumentContextMenu(event) {
      // a right click outside the menu opens a new one; the row handler stops its own
      if (this.menu.visible && !(event.target && event.target.closest && event.target.closest(".menu"))) {
        this.closeMenu();
      }
    },
    closeMenu() {
      if (this.menu.visible) {
        this.menu = { visible: false, x: 0, y: 0, uid: null, items: [] };
      }
    },
    runMenu(item) {
      this.post({ type: "run", command: item.command, uid: this.menu.uid });
      this.closeMenu();
    },
    onKeydown(event) {
      const rows = this.visible;
      const index = rows.findIndex((row) => row.uid === this.activeUid);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const next = event.key === "ArrowDown" ? Math.min(index + 1, rows.length - 1) : Math.max(index - 1, 0);
        if (rows[next]) {
          this.activeUid = rows[next].uid;
        }
        return;
      }
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        const row = rows[index];
        if (!row || !row.collapsible) {
          return;
        }
        const isExpanded = this.isExpanded(row);
        if (event.key === "ArrowRight" && !isExpanded) {
          this.toggle(row);
        } else if (event.key === "ArrowLeft" && isExpanded) {
          this.toggle(row);
        }
        return;
      }
      if (event.key === "Enter" && rows[index]) {
        event.preventDefault();
        this.onRowClick(rows[index]);
        return;
      }
      if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") {
        event.preventDefault();
        const row = rows[index];
        if (row) {
          this.activeUid = row.uid;
          this.menuOpenedAt = Date.now();
          const items = this.menus[row.contextValue];
          if (items && items.length) {
            this.showMenuAt(items, { uid: row.uid, x: 40, y: 40 });
          } else {
            this.pendingMenu = { uid: row.uid, x: 40, y: 40 };
            this.post({ type: "menu", uid: row.uid, x: 40, y: 40 });
          }
        }
        return;
      }
      if (event.key === "Escape") {
        this.clearFilter();
      }
    },
    onGlobalKey(event) {
      if (event.key === "Escape") {
        this.closeMenu();
      }
    },
  },
};
</script>
