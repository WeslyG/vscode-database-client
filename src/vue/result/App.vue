<style>
.columns-hint {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-right: 10px;
  font-size: 12px;
  white-space: nowrap;
  color: var(--vscode-descriptionForeground, #909399);
}
.result-cost-after-sql {
  display: inline-flex;
  align-items: center;
  margin-left: 8px;
  font-size: 12px;
  white-space: nowrap;
  color: var(--vscode-descriptionForeground, #909399);
}
.el-textarea__inner {
  line-height: 1.1;
  padding-bottom: 18px;
}
.edit-column {
  padding: 0px 3px !important;
  line-height: 25px !important;
}
.plx-body--column .edit-filter input {
  height: 25px !important;
  line-height: 25px !important;
}
.el-popover__reference {
  border: var(--border-color) !important;
  background-color: var(--vscode-editor-background) !important;
}
</style>
<template>
  <div id="app" style="padding: 0px 10px;">
    <div ref="hint" class="hint px-0" style="margin-bottom: 3px;padding-left: 0;padding-right: 0;">
      <ConditionFilter
        v-if="isTableResult"
        :fields="result.fields || []"
        :columnList="result.columnList || []"
        v-model:filters="toolbar.conditionFilters"
        :generatedSql="generatedFilterSql"
        :costTime="result.costTime"
        :costLabel="$t('Cost')"
        @apply-row="applyConditionFilters"
        @apply-all="applyConditionFilters"
        @clear="clearConditionFilters"
      />
      <div v-else class="relative" style="width:100%;margin-top: 0px;margin-bottom: 6px;position: relative;">
        <el-input class="sql-pannel" type="textarea" :autosize="{ minRows:2, maxRows:8}"
          v-model="toolbar.sql" @keypress="panelInput" />
          <div style="position: absolute;bottom: 5px;right: 10px;">
          </div>
      </div>
      <div class="toolbar-session" style="display: flex;align-items: center;">
        <div class="excute-box" style="display:flex;align-items: center;padding-right: 15px;">
          <div style="display:inline-flex;align-items: center;font-size:14px;padding-left: 0px;" class="el-pagination__total">
            <span class="cursor-pointer" style="padding: 0px 5px 0px 0px; cursor: pointer;" v-if="info.message" @click="openResult">
              <span v-if="!info.error" style="display:inline-flex;align-items: center;">
                <svg t="1730897237521" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="4311" width="17" height="17"><path d="M512 97.52381c228.912762 0 414.47619 185.563429 414.47619 414.47619s-185.563429 414.47619-414.47619 414.47619S97.52381 740.912762 97.52381 512 283.087238 97.52381 512 97.52381z m193.194667 218.331428L447.21981 581.315048l-103.936-107.812572-52.662858 50.761143 156.379429 162.230857 310.662095-319.683047-52.467809-50.956191z" p-id="4312" fill="#15d422"></path></svg>
                Success
              </span>
              <span v-if="info.error" style="display:inline-flex;align-items: center;">
                <svg t="1730897350201" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="8866" width="17" height="17"><path d="M509.994667 85.333333C275.84 85.333333 85.333333 276.736 85.333333 512s191.402667 426.666667 426.666667 426.666667 426.666667-191.402667 426.666667-426.666667S746.368 85.333333 509.994667 85.333333zM554.666667 725.333333h-85.333334v-85.333333h85.333334v85.333333z m0-170.666666h-85.333334V298.666667h85.333334v256z" p-id="8867" fill="#d81e06"></path></svg>
                Error
              </span>
            </span>
          </div>
          <el-button v-if="hasChanged" size="small" :title="$t('Save')" @click="save" type="warning">
            {{ $t('Save') }}{{ $t('Changes') }}
          </el-button>
          <!-- the statement is not always SQL: Mongo runs db('x').collection('y')... -->
          <el-button v-if="!isTableResult" size="small" :title="$t('Run')" @click="result.data=[];info.message = false;execute(toolbar.sql);">
            {{ $t('Run') }}
          </el-button>
          <!-- a statement that never answers used to leave the spinner up for ever; this
               button drops the session, which is what actually stops the driver -->
          <el-button v-if="table.loading" size="small" type="danger" plain :title="$t('Stop')" @click="cancelQuery">
            {{ $t('Stop') }}
          </el-button>
          <span v-if="!isTableResult" class="result-cost-after-sql">
            {{ $t('Cost') }}: {{ result.costTime || 0 }}ms
          </span>
        </div>
        <span v-if="hiddenColumns > 0" class="columns-hint">
          {{ $t('Showing {0} of {1} columns', [visibleFields.length, (result.fields || []).length]) }}
          <el-button link type="primary" size="small" @click="showAllColumns">{{ $t('Show all') }}</el-button>
        </span>
        <Toolbar style="flex: 1;" :showFullBtn="showFullBtn" v-model:search="table.search"
          :costTime="result.costTime" :showOpenDesignBtn="result.showOpenDesignBtn"
          @sendToVscode="sendToVscode" @export="exportOption.visible = true"
          @insert="$refs.editor.openInsert()" @deleteConfirm="deleteConfirm"
          @run="info.message = false;execute(toolbar.sql);" />
      </div>
      <el-dialog :title="$t('Result')" v-model="resultDialog" top="5vh" @close="closeResult">
        <div v-if="info.message ">
          <div class="info-panel" style="color:red !important;line-height: 1.4;"
            :style="{color: info.error ? 'red !important' : 'green !important'}">
            <div v-html="info.message"></div>
            <div style="margin-top: 10px;">{{ $t('Statement') }}: {{ info.sql }}</div>
          </div>
        </div>
      </el-dialog>
    </div>
    <!-- trigger when click -->
    <vxe-table
      ref="dataTable"
      :data="filterData"
      v-loading="table.loading"
      size="small"
      :row-config="{ isHover: true }"
      :column-config="{ resizable: true }"
      :checkbox-config="{ checkMethod: selectable }"
      :height="remainHeight"
      width="100vw"
      stripe
      border
      @sort-change="sort"
    >
      <vxe-column type="checkbox" width="40" fixed="left" align="center"></vxe-column>
      <vxe-column type="seq" width="40" align="center">
        <template #header>
          <Controller :result="result" :toolbar="toolbar" />
        </template>
      </vxe-column>
      <vxe-column
        v-for="field in visibleFields"
        :key="field.name"
        :field="field.name"
        :title="field.name"
        sortable
        :min-width="computeWidth(field, 0)"
      >
        <template #header="scope">
          <Header :scope="scope" :column="columnOf(field)" />
        </template>
        <template #default="scope">
          <Row
            :scope="scope"
            :result="result"
            :filterObj="toolbar.filter"
            :editList="update.editList"
            @update:editList="update.editList = $event"
            @execute="execute"
            @sendToVscode="sendToVscode"
            @openEditor="openEditor"
          />
        </template>
      </vxe-column>
    </vxe-table>
    <div style="margin-top: 2px;display: flex;background: var(--vscode-editor-background);border-top: 1px solid var(--vscode-textBlockQuote-background);padding: 0px;">
      <Pagination :page="page"  @changePage="changePage"></Pagination>
    </div>
    <EditDialog ref="editor" :dbType="result.dbType" :result="result"
      :database="result.database" :table="result.table" :primaryKey="result.primaryKey"
      :primaryKeyList="result.primaryKeyList || []" :columnList="result.columnList || []" @execute="execute" />
    <ExportDialog v-model:visible="exportOption.visible" @exportHandle="confirmExport" />
  </div>
</template>

<script>
import { getVscodeEvent } from "../util/vscode";
import Row from "./component/Row";
import Controller from "./component/Row/Controller.vue";
import Header from "./component/Row/Header.vue";
import { initialColumns, selectVisibleFields, hiddenColumnCount, columnMeta } from "./util/columns";
import ExportDialog from "./component/ExportDialog.vue";
import Toolbar from "./component/Toolbar";
import Pagination from "./component/Pagination";
import EditDialog from "./component/EditDialog";
import ConditionFilter from "./component/ConditionFilter";
import { util } from "./mixin/util";
import { wrapByDb } from "@/common/wrapper";
import { resolveLocale } from '@/vue/i18n/locale'
const {
  createDefaultFilterRow,
  buildTableFilterSql,
  selectRowsForConditionApply,
} = require("./util/tableFilterSql");
let vscodeEvent;

export default {
  mixins: [util],
  components: {
    ExportDialog,
    EditDialog,
    Toolbar,
    Pagination,
    Controller,
    Row,
    Header,
    ConditionFilter,
  },
  data() {
    return {
      hinHeight: 90,
      showFullBtn: false,
      remainHeight: 0,
      baseTableSql: "",
      conditionFilterApplying: false,
      connection: {},
      resultDialog: false,
      result: {
        data: [],
        dbType: "",
        costTime: 0,
        sql: "",
        primaryKey: null,
        columnList: null,
        primaryKeyList: null,
        database: null,
        table: null,
        tableCount: null,
      },
      page: {
        pageNum: 1,
        pageSize: -1,
        total: null,
      },
      table: {
        search: "",
        loading: true,
        widthItem: {},
      },
      toolbar: {
        sql: null,
        // using to clear filter input value
        filter: {},
        showColumns: [],
        conditionFilters: [],
      },
      exportOption: {
        visible: false,
      },
      info: {
        sql: null,
        message: null,
        error: false,
        needRefresh: true,
      },
      update: {
        editList: [],
        lock: false,
      },
      waitCommitChange: [
      ]
    };
  },
  mounted() {
    this.observeWithResizeObserver();
    this.remainHeight = window.innerHeight - this.hinHeight;
    this.showFullBtn = window.outerWidth / window.innerWidth >= 2;
    window.addEventListener("resize", () => {
      this.remainHeight = window.innerHeight - this.hinHeight;
      this.showFullBtn = window.outerWidth / window.innerWidth >= 2;
    });
    const handlerData = (data, sameTable) => {
      const applyingConditionFilter = this.conditionFilterApplying;
      const previousBaseSql = this.baseTableSql;
      const previousFilters = (this.toolbar.conditionFilters || []).map((row) => ({ ...row }));
      this.result = data;
      this.toolbar.sql = data.sql;

      if (sameTable || applyingConditionFilter) {
        this.clear();
      } else {
        this.reset();
      }
      if (applyingConditionFilter) {
        this.baseTableSql = previousBaseSql || this.baseTableSql || data.sql;
        this.toolbar.conditionFilters = previousFilters;
        this.conditionFilterApplying = false;
      }
      // only es have.
      if (data.total != null) {
        this.page.total = parseInt(data.total);
      } else if (
        this.result.tableCount == 1 &&
        this.page.pageSize < this.result.data.length + 1
      ) {
        this.count();
      } else {
        this.page.total = this.result.data.length - (this.isTableResult ? 0 : 1);
      }
      this.update.editList = [];
      this.update.lock = false;
      this.initConditionFilters();
    };
    const handlerCommon = (res) => {
      if (this.$refs.editor) {
        this.$refs.editor.close();
      }
      this.info.message = res.message;
      this.info.sql = res.sql;
    };
    vscodeEvent = getVscodeEvent();

    vscodeEvent.on("syncState", (state) => {
      this.$i18n.locale.value = resolveLocale(state.lang)
    }).on("updateSuccess", () => {
      for (const index in this.update.editList) {
        const element = this.update.editList[index];
        this.result.data[index] = element;
      }
      this.update.editList = {};
      this.update.lock = false;
      this.$message({
        showClose: true,
        duration: 500,
        message: this.$t("Update Success"),
        type: "success",
      });
    }).on("updateFail", (err) => {
      // Previously emitted with no listener at all: a failed save left the lock on,
      // the pending edits in place and the dirty marker in the title, with no error
      // shown anywhere.
      this.update.lock = false;
      this.$message({
        showClose: true,
        message: (err && err.message) || this.$t("Update Failed"),
        type: "error",
      });
    });
    window.addEventListener("message", ({ data }) => {
      if (!data) return;
      const response = data.content;
      this.result.transId=response.transId;
      this.table.loading = false;
      switch (data.type) {
        case "EXPORT_DONE":
          this.exportOption.visible = false;
          break;
        case "RUN":
          // a RUN means the statement is about to execute, so the grid is stale from here
          // on. The old test compared transaction ids, which are not sent with a RUN, so a
          // slow query showed the previous result with no sign that anything was happening.
          this.toolbar.sql = response.sql;
          this.table.loading = true;
          break;
        case "DATA":
          handlerData(response);
          break;
        case "NEXT_PAGE":
          this.result.data = response.data;
          this.result.costTime=response.costTime;
          this.toolbar.sql = response.sql;
          if (!this.isTableResult) {
            this.result.data.unshift({ isFilter: true, content: "" });
          }
          break;
        case "COUNT":
          this.page.total = parseInt(response.data);
          break;
        case "DML":
        case "DDL":
        case "MESSAGE_BLOCK":
          handlerCommon(response);
          this.info.error = false;
          this.info.needRefresh = false;
          if (
            response.message.indexOf("AffectedRows") != -1 ||
            response.isInsert
          ) {
            this.refresh();
          }
          break;
        case "ERROR":
          this.conditionFilterApplying = false;
          handlerCommon(response);
          this.info.error = true;
          break;
        case "MESSAGE":
          if (response.message) {
            this.$message({
              showClose: true,
              duration: 1000,
              message: response.message,
              type: response.success ? "success" : "error",
            });
          }
          this.refresh();
          break;
      }
    });
    vscodeEvent.emit("init");
    window.addEventListener("keyup", (event) => {
      if (event.key == "c" && event.ctrlKey) {
        document.execCommand("copy");
      }
    });
  },
  beforeUnmount() {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
  },
  methods: {
    closeResult() {
      this.resultDialog = false;
      this.$forceUpdate();
    },
    openResult() {
      this.resultDialog = true;
      this.$forceUpdate();
    },
    resetChange() {
      this.update = {
        editList: [],
        lock: false,
      }
    },
    changePageSize(size) {
      if (Object.keys(this.update.editList).length > 0) {
        this.$confirm(this.$t('This action will lose unsaved changes.'), this.$t("Warning"), {
        confirmButtonText: this.$t('OK'),
        cancelButtonText: this.$t('Cancel'),
        type: "warning",
      })
        .then(() => {
          this.resetChange();
          this.page.pageSize = size;
          vscodeEvent.emit("changePageSize", size);
          this.changePage(0);
        })
        .catch((e) => {
        });
      } else {
        this.page.pageSize = size;
        vscodeEvent.emit("changePageSize", size);
        this.changePage(0);
      }
    },
    observeWithResizeObserver() {
      const element = this.$refs.hint;
      const observer = new ResizeObserver(entries => {
        entries.forEach(entry => {
          this.hinHeight = entry.contentRect.height + 43;
          this.remainHeight = window.innerHeight - this.hinHeight;
          this.showFullBtn = window.outerWidth / window.innerWidth >= 2;
        });
      });

      observer.observe(element);
      this.resizeObserver = observer;
    },
    panelInput(event){
      if(event.code=='Enter' && event.ctrlKey){
        this.execute(this.toolbar.sql)
        event.stopPropagation()
      }
    },
    buildConditionRow(fieldName) {
      const row = createDefaultFilterRow(fieldName ? [{ name: fieldName }] : (this.result.fields || []));
      const column = (this.result.columnList || []).find((item) => item.name === row.field);
      return {
        id: `${Date.now()}-${Math.random()}`,
        ...row,
        type: column ? (column.simpleType || column.type) : undefined,
      };
    },
    initConditionFilters() {
      if (!this.isTableResult) {
        this.toolbar.conditionFilters = [];
        this.baseTableSql = "";
        return;
      }

      if (!this.baseTableSql) {
        this.baseTableSql = this.result.sql;
      }

      if (this.toolbar.conditionFilters.length === 0) {
        this.toolbar.conditionFilters = [this.buildConditionRow()];
      }
    },
    applyConditionFilters(rowIndex) {
      const rows = selectRowsForConditionApply(this.toolbar.conditionFilters, rowIndex);

      const sql = buildTableFilterSql(
        this.baseTableSql || this.result.sql,
        rows,
        this.result.dbType,
        wrapByDb,
        (type, value) => this.wrapQuote(type, value === "EMPTY" ? "" : value)
      );
      if (!sql || sql === `${String(this.baseTableSql || this.result.sql || "").trim().replace(/;+\s*$/, "")};`) {
        return;
      }
      this.conditionFilterApplying = true;
      this.info.message = false;
      this.execute(sql);
    },
    clearConditionFilters() {
      this.conditionFilterApplying = false;
      this.toolbar.conditionFilters = [this.buildConditionRow()];
      if (this.baseTableSql || this.result.sql) {
        this.execute(this.baseTableSql || this.result.sql);
      }
    },
    selectable({row}) {
      return this.editable && !row.isFilter;
    },
    save() {
      // The guard used to be `length == 0 && lock`, which is false whenever there
      // are edits -- so the lock never blocked anything and repeated clicks resent
      // the whole batch.
      if (this.update.lock) {
        return;
      }
      if (Object.keys(this.update.editList).length == 0) {
        return;
      }
      const statements = [];
      try {
        for (const index in this.update.editList) {
          const element = this.update.editList[index];
          const statement = this.$refs.editor.buildUpdateStatement(
            element,
            this.result.data[index]
          );
          if (statement) {
            statements.push(statement);
          }
        }
      } catch (err) {
        // buildUpdateStatement reports the reason itself (no primary key, ...).
        return;
      }
      if (!statements.length) {
        return;
      }
      this.update.lock = true;
      // Structured statements, executed one at a time inside a transaction. A single
      // concatenated string committed each statement separately, so a failure part
      // way through left some edits applied and the rest silently dropped.
      vscodeEvent.emit("saveModify", { statements });
    },
    sendToVscode(event, param) {
      vscodeEvent.emit(event, param);
    },
    openEditor(row, isCopy) {
      if (Object.keys(this.update.editList).length > 0) {
        this.$confirm(this.$t('This action will lose unsaved changes.'), this.$t("Warning"), {
          confirmButtonText: this.$t('OK'),
          cancelButtonText: this.$t('Cancel'),
          type: "warning",
        })
          .then(() => {
            this.resetChange();
            if (isCopy) {
              this.$refs.editor.openCopy(row);
            } else {
              this.$refs.editor.openEdit(row);
            }
          })
          .catch((e) => {
          });
      } else {
        if (isCopy) {
            this.$refs.editor.openCopy(row);
          } else {
            this.$refs.editor.openEdit(row);
          }
      }
    },
    confirmExport(exportOption) {
      vscodeEvent.emit("export", {
        option: {
          ...exportOption,
          sql: this.result.sql,
          table: this.result.table,
        },
      });
    },
    sort(row) {
      const sortField = row.prop || row.property || row.field || (row.column && row.column.field);
      if (!sortField || !row.order) {
        return;
      }
      if (this.result.dbType == "ElasticSearch") {
        vscodeEvent.emit("esSort", [{ [sortField]: { order: row.order } }]);
        return;
      }
      let sortSql = this.result.sql
        .replace(/\n/, " ")
        .replace(";", "")
        .replace(/order by .+? (desc|asc)?/gi, "")
        .replace(/\s?(limit.+)?$/i, ` ORDER BY ${sortField} ${row.order} $1 `);
      this.execute(sortSql + ";");
    },
    getTypeByColumn(key) {
      if (!this.result.columnList) return;
      for (const column of this.result.columnList) {
        if (column.name === key) {
          return column.simpleType || column.type;
        }
      }
    },
    getSelectedRows() {
      const table = this.$refs.dataTable;
      if (!table) {
        return [];
      }
      if (typeof table.getCheckboxRecords === "function") {
        return table.getCheckboxRecords();
      }
      if (typeof table.getSelectRecords === "function") {
        return table.getSelectRecords();
      }
      return [];
    },
    deleteConfirm() {
      const datas = this.getSelectedRows();
      if (!datas || datas.length == 0) {
        this.$message({
          type: "warning",
          message: this.$t('You need to select at least one row of data.')
        });
        return;
      }
      this.$confirm(this.$t('Are you sure you want to delete this data?'), this.$t("Warning"), {
        confirmButtonText: this.$t('OK'),
        cancelButtonText: this.$t('Cancel'),
        type: "warning",
      })
        .then(() => {
          // Elasticsearch addresses a document by its _id, and the id is a path segment:
          // quoting it the way a SQL literal is quoted produced DELETE /orders/_doc/'A-1001'
          // and the server answered 404, so nothing was ever deleted.
          const esIds =
            this.result.dbType == "ElasticSearch"
              ? datas
                  .filter((record) => record[this.result.primaryKey] != null)
                  .map((record) => String(record[this.result.primaryKey]))
              : [];
          let checkboxRecords = datas
            .filter(
              (checkboxRecord) => checkboxRecord[this.result.primaryKey] != null
            )
            .map((checkboxRecord) =>
              this.wrapQuote(
                this.getTypeByColumn(this.result.primaryKey),
                checkboxRecord[this.result.primaryKey]
              )
            );
          let deleteSql = null;
          if (this.result.dbType == "ElasticSearch") {
            // the bulk body has to end with a newline, and the ids go in raw: they are
            // document ids, not string literals
            deleteSql =
              esIds.length > 1
                ? `POST /_bulk\n${esIds
                    .map(
                      (id) =>
                        `{ "delete" : { "_index" : "${this.result.table}", "_id" : ${JSON.stringify(id)} } }`
                    )
                    .join("\n")}\n`
                : `DELETE /${this.result.table}/_doc/${encodeURIComponent(esIds[0])}`;
          } else if (this.result.dbType == "MongoDB") {
            deleteSql = `db('${this.result.database}').collection("${
              this.result.table
            }")
              .deleteMany({_id:{$in:[${checkboxRecords.join(",")}]}})`;
          } else {
            const table=wrapByDb(this.result.table,this.result.dbType);
            // A composite primary key needs every column in the WHERE clause.
            // result.primaryKey only holds the LAST key column, so deleting one row
            // of order_item(order_id, product_id) used to run
            // DELETE ... WHERE product_id=5 and remove that product from every order.
            const pkList = this.result.primaryKeyList || [];
            if (pkList.length > 1) {
              // Same guard as the single-key path below: a row missing any key column
              // cannot be addressed, and emitting "=null" would match nothing.
              const addressable = datas.filter((record) =>
                pkList.every((pk) => record[pk.name] != null)
              );
              if (!addressable.length) {
                this.$message.error(this.$t("Delete canceled"));
                return;
              }
              const rowClauses = addressable.map((record) =>
                "(" +
                pkList
                  .map(
                    (pk) =>
                      `${wrapByDb(pk.name, this.result.dbType)}=${this.wrapQuote(
                        pk.simpleType || pk.type,
                        record[pk.name]
                      )}`
                  )
                  .join(" AND ") +
                ")"
              );
              deleteSql = `DELETE FROM ${table} WHERE ${rowClauses.join(" OR ")}`;
            } else {
              const pkName = wrapByDb(this.result.primaryKey, this.result.dbType);
              deleteSql =
                checkboxRecords.length > 1
                  ? `DELETE FROM ${table} WHERE ${pkName} in (${checkboxRecords.join(",")})`
                  : `DELETE FROM ${table} WHERE ${pkName}=${checkboxRecords[0]}`;
            }
          }
          this.execute(deleteSql);
        })
        .catch((e) => {
          if (e) {
            this.$message.error(e);
          } else {
            this.$message({ type: "warning", message: this.$t("Delete canceled") });
          }
        });
    },
    /**
     * compute column row width, get maxium of fieldName or value or fieldType by top 10 row.
     */
    computeWidth(field, index) {
      // only compute once.
      let key = field.name;
      if (this.table.widthItem[key]) return this.table.widthItem[key];
      if (!index) index = 0;
      if (!this.result.data[index] || index > 10) return 70;
      const value = this.result.data[index][key];
      var dynamic = Math.max(
        (key + "").length * 10,
        (value + "").length * 10,
        (field.type + "").length * 10
      );
      if (dynamic > 150) dynamic = 150;
      if (dynamic < 70) dynamic = 70;
      var nextDynamic = this.computeWidth(field, index + 1);
      if (dynamic < nextDynamic) dynamic = nextDynamic;
      // cache column width
      this.table.widthItem[key] = dynamic;
      return dynamic;
    },
    refresh() {
      if (this.result.sql) {
        this.execute(this.result.sql);
      }
    },
    count() {
      if (!this.result.table) return;
      this.info.message = null;
      vscodeEvent.emit("count", { sql: this.result.sql });
    },
    cancelQuery() {
      vscodeEvent.emit("cancel", {});
    },
    execute(sql) {
      if (!sql) return;
      vscodeEvent.emit("execute", {
        sql,
      });
      this.table.loading = true;
    },
    changePage(pageNum, jump) {
      if (Object.keys(this.update.editList).length > 0) {
        this.$confirm(this.$t('This action will lose unsaved changes.'), this.$t("Warning"), {
        confirmButtonText: this.$t('OK'),
        cancelButtonText: this.$t('Cancel'),
        type: "warning",
      })
        .then(() => {
          this.resetChange();
          vscodeEvent.emit("next", {
            sql: this.result.sql,
            pageNum: jump ? pageNum : this.page.pageNum + pageNum,
            pageSize: this.page.pageSize,
          });
          this.table.loading = true;
        })
        .catch((e) => {
        });
      } else {
        vscodeEvent.emit("next", {
            sql: this.result.sql,
            pageNum: jump ? pageNum : this.page.pageNum + pageNum,
            pageSize: this.page.pageSize,
          });
          this.table.loading = true;
      }
    },
    initShowColumn() {
      // the first screen of a two-hundred-field document must not be a wall of headers
      this.toolbar.showColumns = initialColumns(this.result.fields);
    },
    showAllColumns() {
      this.toolbar.showColumns = initialColumns(this.result.fields, 0);
    },
    columnOf(field) {
      return columnMeta(this.result.columnList, field && field.name);
    },
    // show call when load same table data
    clear() {
      // reset page
      this.page.pageNum = 1;
      this.page.pageSize = this.result.pageSize;
      this.page.total = null;
      // info
      if (this.info.needRefresh) {
        this.info.message = null;
      } else {
        this.info.needRefresh = true;
      }
      // loading
      this.table.loading = false;
    },
    // show call when change table
    reset() {
      this.clear();
      // table
      this.table.widthItem = {};
      this.initShowColumn();
      // add filter row
      if (this.result.columnList && !this.isTableResult) {
        this.result.data.unshift({ isFilter: true, content: "" });
      }
      this.baseTableSql = this.isTableResult ? this.result.sql : "";
      this.toolbar.conditionFilters = [];
      // toolbar
      if (!this.result.sql.match(/\bwhere\b/gi)) {
        this.toolbar.filter = {};
        this.$refs.dataTable.clearSort();
      }
    },
  },
  computed: {
    visibleFields() {
      return selectVisibleFields(this.result.fields, this.toolbar.showColumns);
    },
    hiddenColumns() {
      return hiddenColumnCount(this.result.fields, this.toolbar.showColumns);
    },
    hasChanged() {
      return Object.keys(this.update.editList).length > 0;
    },
    isTableResult() {
      return this.result.tableCount == 1 &&
        this.result.table &&
        this.result.columnList &&
        this.result.columnList.length > 0 &&
        this.result.dbType !== "MongoDB" &&
        this.result.dbType !== "ElasticSearch";
    },
    generatedFilterSql() {
      if (!this.isTableResult) {
        return this.result.sql || "";
      }
      return buildTableFilterSql(
        this.baseTableSql || this.result.sql,
        this.toolbar.conditionFilters,
        this.result.dbType,
        wrapByDb,
        (type, value) => this.wrapQuote(type, value === "EMPTY" ? "" : value)
      );
    },
    filterData() {
      return this.result.data.filter(
        (data) =>
          !this.table.search ||
          JSON.stringify(data)
            .toLowerCase()
            .includes(this.table.search.toLowerCase())
      );
    },
    editable() {
      return this.result.primaryKey && this.result.tableCount == 1;
    },
    columnCount() {
      if (this.result.data == undefined || this.result.data[0] == undefined)
        return 0;
      return Object.keys(this.result.data[0]).length;
    },
  },
};
</script>
