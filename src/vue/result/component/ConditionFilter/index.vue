<template>
  <div class="condition-filter">
    <div
      v-for="(row, index) in localFilters"
      :key="row.id || index"
      class="condition-filter__row"
      :class="{ 'condition-filter__row--disabled': !row.enabled }"
    >
      <el-checkbox v-model="row.enabled" @change="emitFilters"></el-checkbox>

      <el-select
        v-model="row.field"
        size="small"
        class="condition-filter__field"
        filterable
        @change="onFieldChange(row)"
      >
        <el-option
          v-for="field in fieldOptions"
          :key="field.value"
          :label="field.label"
          :value="field.value"
        ></el-option>
      </el-select>

      <el-select
        v-if="row.field !== RAW_SQL_FIELD"
        v-model="row.operator"
        size="small"
        class="condition-filter__operator"
        @change="emitFilters"
      >
        <el-option
          v-for="operator in operators"
          :key="operator"
          :label="operator"
          :value="operator"
        ></el-option>
      </el-select>
      <div v-else class="condition-filter__operator-placeholder"></div>

      <el-input
        v-model="row.value"
        size="small"
        class="condition-filter__value"
        :placeholder="row.field === RAW_SQL_FIELD ? 'Raw SQL' : $t('Value')"
        @input="emitFilters"
        @keyup.enter="applyRow(index)"
        @keyup.ctrl.enter="applyAll"
      ></el-input>

      <el-tooltip :content="$t('Apply')" placement="bottom" :open-delay="350">
        <el-button size="small" @click="applyRow(index)"><el-icon><CaretRight /></el-icon></el-button>
      </el-tooltip>
      <el-tooltip :content="$t('Remove condition')" placement="bottom" :open-delay="350">
        <el-button size="small" @click="removeRow(index)"><el-icon><Minus /></el-icon></el-button>
      </el-tooltip>
      <el-tooltip :content="$t('Add condition')" placement="bottom" :open-delay="350">
        <el-button size="small" @click="addRow(index + 1)"><el-icon><Plus /></el-icon></el-button>
      </el-tooltip>
    </div>

    <div class="condition-filter__footer">
      <el-tooltip :content="$t('Add condition')" placement="bottom" :open-delay="350">
        <el-button size="small" @click="addRow(localFilters.length)"><el-icon><Operation /></el-icon></el-button>
      </el-tooltip>
      <el-button size="small" @click="$emit('clear')">{{ $t('Clear filters') }}</el-button>
      <el-popover placement="bottom-start" width="520" trigger="click">
        <pre class="condition-filter__sql">{{ generatedSql }}</pre>
        <template #reference>
          <el-button size="small">SQL</el-button>
        </template>
      </el-popover>
      <span v-if="costTime != null && costTime !== ''" class="condition-filter__cost">
        {{ costLabel }}: {{ costTime }}ms
      </span>
      <span class="condition-filter__spacer"></span>
      <el-button size="small" type="primary" @click="applyAll">{{ $t('Apply all') }}</el-button>
    </div>
  </div>
</template>

<script>
import { CaretRight, Minus, Operation, Plus } from '@element-plus/icons-vue';

const {
  RAW_SQL_FIELD,
  createDefaultFilterRow,
} = require("../../util/tableFilterSql");

export default {
  components: { CaretRight, Minus, Operation, Plus },
  props: {
    fields: { type: Array, default: () => [] },
    columnList: { type: Array, default: () => [] },
    filters: { type: Array, default: () => [] },
    generatedSql: { type: String, default: "" },
    costTime: { type: [Number, String], default: null },
    costLabel: { type: String, default: "Cost" },
  },
  emits: ["update:filters", "apply-row", "apply-all", "clear"],
  data() {
    return {
      RAW_SQL_FIELD,
      operators: ["=", "<>", ">", ">=", "<", "<=", "LIKE", "NOT LIKE", "IS NULL", "IS NOT NULL"],
      localFilters: [],
    };
  },
  computed: {
    fieldOptions() {
      const seen = {};
      const fields = (this.fields || [])
        .filter((field) => field && field.name && !seen[field.name] && (seen[field.name] = true))
        .map((field) => ({ label: field.name, value: field.name }));

      return [{ label: "Raw SQL", value: RAW_SQL_FIELD }, ...fields];
    },
  },
  watch: {
    filters: {
      immediate: true,
      deep: true,
      handler(value) {
        this.localFilters = (value || []).map((row, index) => ({
          id: row.id || `${Date.now()}-${index}`,
          enabled: row.enabled !== false,
          field: row.field || RAW_SQL_FIELD,
          operator: row.operator || "=",
          value: row.value || "",
          type: row.type,
        }));
      },
    },
  },
  methods: {
    makeRow() {
      const row = {
        id: `${Date.now()}-${Math.random()}`,
        ...createDefaultFilterRow(this.fields),
      };
      this.syncRowType(row);
      return row;
    },
    syncRowType(row) {
      const column = (this.columnList || []).find((item) => item.name === row.field);
      row.type = column ? (column.simpleType || column.type) : undefined;
    },
    emitFilters() {
      this.$emit("update:filters", this.localFilters.map((row) => ({ ...row })));
    },
    addRow(index) {
      this.localFilters.splice(index, 0, this.makeRow());
      this.emitFilters();
    },
    removeRow(index) {
      this.localFilters.splice(index, 1);
      if (this.localFilters.length === 0) {
        this.localFilters.push(this.makeRow());
      }
      this.emitFilters();
    },
    onFieldChange(row) {
      if (row.field === RAW_SQL_FIELD) {
        row.operator = "=";
        row.type = undefined;
      } else {
        this.syncRowType(row);
      }
      this.emitFilters();
    },
    applyRow(index) {
      this.emitFilters();
      this.$emit("apply-row", index);
    },
    applyAll() {
      this.emitFilters();
      this.$emit("apply-all");
    },
  },
};
</script>

<style scoped>
.condition-filter {
  border-bottom: 1px solid var(--vscode-textBlockQuote-background);
  padding: 4px 0;
}

.condition-filter__row {
  display: grid;
  grid-template-columns: 24px minmax(110px, 160px) 104px minmax(150px, 1fr) 32px 32px 32px;
  gap: 6px;
  align-items: center;
  margin-bottom: 4px;
}

.condition-filter__row--disabled {
  opacity: 0.55;
}

.condition-filter__field,
.condition-filter__operator,
.condition-filter__operator-placeholder,
.condition-filter__value {
  min-width: 0;
}

.condition-filter__footer {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
}

.condition-filter__spacer {
  flex: 1;
}

.condition-filter__sql {
  margin: 0;
  white-space: pre-wrap;
  color: var(--vscode-editor-foreground);
  background: var(--vscode-editor-background);
}

.condition-filter__cost {
  display: inline-flex;
  align-items: center;
  margin-left: 2px;
  padding: 0 4px;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  color: var(--vscode-descriptionForeground, #909399);
}

/* Keep tooltip triggers inside 32px grid tracks */
.condition-filter__row :deep(.el-tooltip__trigger),
.condition-filter__row > :deep(.el-tooltip),
.condition-filter__row > :deep(span) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-width: 0;
}

.condition-filter :deep(.el-button--small) {
  padding: 6px 8px;
}

/* Icon-only row actions: override Element UI2 leftovers in auto.css */
.condition-filter__row :deep(.el-button),
.condition-filter__row :deep(.el-button.el-button--small) {
  width: 28px !important;
  min-width: 28px !important;
  max-width: 28px !important;
  height: 28px !important;
  padding: 0 !important;
  margin: 0 !important;
  display: inline-flex !important;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  flex-shrink: 0;
}

.condition-filter__row :deep(.el-button + .el-button),
.condition-filter__row :deep(.el-tooltip__trigger + .el-tooltip__trigger .el-button),
.condition-filter__footer :deep(.el-button + .el-button) {
  margin-left: 0 !important;
}

.condition-filter :deep(.el-button .el-icon),
.condition-filter :deep(.el-button [class*="el-icon"]) {
  margin: 0 !important;
  font-family: inherit !important;
  font-size: 14px;
  width: 14px;
  height: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

.condition-filter :deep(.el-button .el-icon svg) {
  width: 1em;
  height: 1em;
  display: block;
}

/* Prevent legacy [class^=el-icon-] font rules from blanking SVG icons */
.condition-filter :deep(.el-button .el-icon::before),
.condition-filter :deep(.el-button .el-icon::after) {
  content: none !important;
  display: none !important;
}
</style>
