<template>
  <div id="app">
    <el-container direction="vertical" class="key-tab-container">
      <!-- key info -->
      <div class="key-toolbar">
        <div class="key-identity">
          <span class="key-type-badge">{{ key.type || 'key' }}</span>
          <el-input ref="keyNameInput" v-model="edit.name" @keyup.enter="rename"
                    class="key-name-input" placeholder="set to rename key">
            <template #suffix>
              <el-icon class="cursor-pointer" :title="'Click to rename'" @click="rename"><Check /></el-icon>
            </template>
          </el-input>
        </div>

        <div class="key-ttl">
          <el-input v-model="edit.ttl" @keyup.enter="ttlKey" type="number">
            <template #prepend>
              <span>TTL</span>
            </template>
            <template #suffix>
              <el-icon class="cursor-pointer" :title="'Click to change ttl'" @click="ttlKey"><Check /></el-icon>
            </template>
          </el-input>
        </div>

        <div class="key-actions">
          <el-button class="key-action-btn" type="danger" @click="deleteKey" :icon="Delete" title="Delete key"></el-button>
          <el-button class="key-action-btn" type="success" @click="refresh" :icon="Refresh" title="Reload key"></el-button>
          <template v-if="key.type=='string'">
            <el-select v-model="selectedView" class="format-selector" size="small">
              <template #prefix>
                <span class="fa fa-sitemap"></span>
              </template>
              <el-option v-for="item in viewers" :key="item.value" :label="item.text" :value="item.value">
              </el-option>
            </el-select>
            <el-button class="key-save-btn" type="primary" @click="update()">Save</el-button>
          </template>
        </div>
      </div>

      <!-- key content -->
      <div class="key-content-string" v-if="key.type=='string'">
        <span v-if='binary' class='formater-binary'>Hex</span>
        <div class="value-panel">
          <div v-if="selectedView=='ViewerText'" class="value-fill">
            <el-input class="value-textarea" type="textarea" resize="none" v-model='edit.content'></el-input>
          </div>
          <!-- Json -->
          <div v-if="selectedView=='ViewerJson'" class="value-fill">
            <pre v-html="editTemp" contenteditable="true" class="json-panel" @input="changeByJson"></pre>
          </div>
        </div>
      </div>
      <!-- array content -->
      <div v-if="key.type=='list' || key.type=='set' || key.type=='zset' || key.type=='hash' ">
        <div>
          <!-- add button -->
          <el-form :inline="true" size="small">
            <el-form-item>
              <el-button size="small" type="primary" @click='editDialogVisiable=true'>
                Add New
              </el-button>
            </el-form-item>
          </el-form>
          <!-- edit & add dialog -->
          <el-dialog :title="dialogTitle" v-model="editDialogVisiable">
            <el-form>
              <el-form-item label="key" v-if="key.type=='hash'">
                <el-input v-model="addKey"></el-input>
              </el-form-item>
              <el-form-item label="Value">
                <el-input v-model="addData"></el-input>
              </el-form-item>
            </el-form>
            <template #footer>
              <div class="dialog-footer">
                <el-button @click="editDialogVisiable = false">Cancel</el-button>
                <el-button type="primary" @click="confirmAdd">Confirm</el-button>
              </div>
            </template>
          </el-dialog>
        </div>
        <!-- content table -->
        <div>
          <el-table :data="key.content" stripe size="small" border>
            <el-table-column type="index" label="ID" sortable width="60" align="center">
            </el-table-column>
            <el-table-column v-if="key.type=='hash'" resizable sortable label="Key" align="center">
              <template #default="scope">
                {{scope.row.key}}
              </template>
            </el-table-column>
            <el-table-column resizable sortable show-overflow-tooltip label="Value" align="center">
              <template #default="scope">
                {{key.type=='hash'?scope.row.value:scope.row}}
              </template>
            </el-table-column>
            <el-table-column label="Operation" width="150" align="center">
              <template #default="scope">
                <el-button type="primary" link @click="showEditDialog(scope.row)" :icon="Edit" circle v-if="key.type=='hash'">
                </el-button>
                <el-button type="primary" link @click="deleteLine(scope.row)" :icon="Delete" circle>
                </el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </div>
      <!-- hset -->
    </el-container>
  </div>
</template>

<script>
import formatHighlight from "json-format-highlight";
import { Check, Delete, Edit, Refresh } from "@element-plus/icons-vue";

import { getVscodeEvent } from "../util/vscode";
import { formatBytes } from "@/common/formatBytes";
let vscodeEvent;

export default {
  components: { Check, Delete, Edit, Refresh },
  setup() {
    return { Check, Delete, Edit, Refresh };
  },
  unmounted() {
    vscodeEvent.destroy();
  },
  mounted() {
    vscodeEvent = getVscodeEvent();
    vscodeEvent
      .on("detail", (data) => {
        this.key = data.res;
        this.edit = this.deepClone(data.res);
        this.editTemp = this.jsonContent();
        const temp = this.edit.content + "".trim();
        this.selectedView =
          temp.startsWith("[") || temp.startsWith("{")
            ? "ViewerJson"
            : "ViewerText";
      })
      .on("msg", (content) => {
        this.$message.success(content);
      })
      .on("refresh", () => {
        this.editDialogVisiable = false;
        this.editModel=false;
        this.addData = null;
        this.addKey = null;
        this.refresh();
      });
    vscodeEvent.emit("route-" + this.$route.name);
  },
  data() {
    return {
      addKey: "",
      addData: "",
      editModel: false,
      key: { name: "", ttl: -1, content: null },
      // copy from key
      edit: { name: "", ttl: -1, content: null },
      editTemp: null,
      editDialogVisiable: false,
      binary: false,

      selectedView: "ViewerText",
      viewers: [
        { value: "ViewerText", text: "Text" },
        { value: "ViewerJson", text: "Json" },
      ],
      textrows: 6,
    };
  },
  computed: {
    dialogTitle() {
      const edit = this.editModel;
      switch (this.key.type) {
        case "hash":
          return edit ? "Edit Hash" : "Add to hash";
        case "set":
          return edit ? "Edit Set" : "Add to set";
        case "zset":
          return edit ? "Edit ZSet" : "Add to zset";
        case "list":
          return edit ? "Edit List" : "Add to list";
      }
      return "";
    },

  },
  methods: {
    changeByJson(event) {
      this.edit.content = event.target.innerText;
    },
    jsonContent() {
      try {
        return formatHighlight(JSON.parse(this.edit.content), {
          keyColor: "#C792EA",
          numberColor: "#CE9178",
          stringColor: "#92D69E",
          trueColor: "#569cD6",
          falseColor: "#569cD6",
          nullColor: "#569cD6",
        });
      } catch (error) {
        // not JSON: show it as the raw text the user typed
        return this.edit.content;
      }
    },
    refresh() {
      vscodeEvent.emit("refresh", { key: this.key });
    },
    confirmAdd() {
      vscodeEvent.emit("add", {
        key: this.addKey,
        value: this.addData,
        editModel: this.editModel,
      });
    },
    showEditDialog(row) {
      this.addKey=row.key
      this.addData=row.value
      this.editModel=true;
      this.editDialogVisiable=true
    },
    deleteLine(row) {
      vscodeEvent.emit("deleteLine", row);
    },
    deleteKey() {
      this.$confirm("Are you sure you want to delete this key?", "Warning", {
        confirmButtonText: "OK",
        cancelButtonText: "Cancel",
        type: "warning",
      }).then(() => {
        vscodeEvent.emit("del", { key: { name: this.key.name } });
        this.key = {};
        this.edit = {};
      });
    },
    rename() {
      vscodeEvent.emit("rename", {
        key: { name: this.key.name, newName: this.edit.name },
      });
    },
    ttlKey() {
      vscodeEvent.emit("ttl", {
        key: { name: this.key.name, ttl: this.edit.ttl },
      });
    },
    update() {
      vscodeEvent.emit("update", {
        key: {
          name: this.key.name,
          type: this.key.type,
          content: this.edit.content,
        },
      });
    },
    deepClone(obj) {
      let objClone = Array.isArray(obj) ? [] : {};
      if (obj && typeof obj === "object") {
        for (let key in obj) {
          if (obj.hasOwnProperty(key)) {
            if (obj[key] && typeof obj[key] === "object") {
              objClone[key] = this.deepClone(obj[key]);
            } else {
              objClone[key] = obj[key];
            }
          }
        }
      }
      return objClone;
    },
  },
};
</script>
<style scoped>
.json-panel {
  line-height: 1.3;
  background: #292a2b;
  font-family: var(--vscode-editor-font-family);
}

body {
  background-color: #ffffff;
  font-family: var(--vscode-font-family);
}

.value-panel {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}

/* the panel is a column: toolbar on top, the value fills what is left */
.key-tab-container {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100vh;
  box-sizing: border-box;
  margin: 0;
  padding: 10px 12px;
}

.key-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.key-identity {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 320px;
  min-width: 220px;
}

.key-name-input {
  flex: 1 1 auto;
  min-width: 0;
}

.key-ttl {
  flex: 0 0 160px;
}

.key-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

/* icon-only buttons: a square, with the icon in the middle. Without a size the legacy
   theme's padding made them wide and left the icon off-centre. */
.key-action-btn {
  width: 32px;
  height: 32px;
  min-width: 32px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

/* every control in the toolbar is the same height as the inputs next to it */
.key-toolbar .el-select,
.key-toolbar .el-select__wrapper {
  height: 32px;
  min-height: 32px;
}

.key-save-btn {
  height: 32px;
  padding: 0 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.key-content-string {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}

.value-fill {
  height: 100%;
}

.value-textarea,
.value-textarea .el-textarea__inner {
  height: 100%;
  font-family: var(--vscode-editor-font-family);
}

.json-panel {
  margin: 0;
  height: 100%;
  overflow: auto;
  padding: 8px;
  border: 1px solid var(--vscode-input-border, #3c3c3c);
  border-radius: 2px;
  box-sizing: border-box;
}

.el-form-item{
margin: 3px;
}

.key-header-info {
  margin-top: 15px;
}

.key-content-container {
  margin-top: 15px;
}

.key-detail-filter-value {
  width: 60%;
  height: 24px;
  padding: 0 5px;
}

/*tooltip in table width limit*/
.el-tooltip__popper {
  max-width: 50%;
}

.content-binary {
  color: #7ab3ef;
  font-size: 80%;
  float: left;
}

/* header */
.key-type-badge {
  flex: 0 0 auto;
  min-width: 56px;
  height: 32px;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-transform: capitalize;
  text-align: center;
  border-radius: 2px;
  font-size: 12px;
  color: var(--vscode-badge-foreground, #fff);
  background: var(--vscode-badge-background, #4d4d4d);
}

/* viewer: the row is spaced by the toolbar's gap, not by margins on one control */
.format-selector {
  width: 122px;
}

.format-selector .el-input__inner {
  height: 22px;
}

.dark-mode .text-formated-container {
  border-color: #7f8ea5;
}

/*key field span*/
.vjs__tree span {
  color: #616069;
}

.dark-mode .vjs__tree span:not([class^="vjs"]) {
  color: #ebebec;
}

/*brackets*/
.dark-mode .vjs__tree .vjs__tree__node {
  color: #9e9ea2;
}

.dark-mode .vjs__tree .vjs__tree__node:hover {
  color: #20a0ff;
}

.collapse-container {
  height: 27px;
}

.collapse-container .collapse-btn {
  float: right;
  padding: 9px 0;
}

.formater-binary {
  padding-left: 5px;
  color: #7ab3ef;
  font-size: 80%;
}
</style>
