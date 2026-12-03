<template>
<div>
  <el-popover placement="bottom" :title="$t('Select columns to show')" width="240" trigger="click" type="primary">
    <!-- a document with two hundred fields needs a way to find the one column you want -->
    <el-input v-model="search" size="small" :placeholder="$t('Filter columns')" clearable style="margin-bottom: 6px;" />
    <div style="margin-bottom: 6px;">
      <el-button link size="small" @click="showAll">{{ $t('All') }}</el-button>
      <el-button link size="small" @click="showNone">{{ $t('None') }}</el-button>
    </div>
    <el-checkbox-group v-model="toolbar.showColumns" style="max-height: 320px; overflow: auto;">
      <el-checkbox v-for="column in filteredColumns" :value="column.value" :key="column.value">
        {{ column.name }}
      </el-checkbox>
    </el-checkbox-group>
    <template #reference>
      <el-button circle title="Select columns to show" size="small">
        <el-icon><Search /></el-icon>
      </el-button>
    </template>
  </el-popover>
</div>
</template>

<script>
import { Search } from '@element-plus/icons-vue';

export default {
    components: { Search },
    props: ['result', 'toolbar'],
    data() {
        return { search: '' };
    },
    computed: {
        // the selection is stored lowercased, so the checkbox has to be too: with the original
        // case a field named `userId` could never be unchecked
        columns() {
            return (this.result.fields || [])
                .filter((field) => field && field.name)
                .map((field) => ({ name: field.name, value: String(field.name).toLowerCase() }));
        },
        filteredColumns() {
            const needle = this.search.trim().toLowerCase();
            if (!needle) {
                return this.columns;
            }
            return this.columns.filter((column) => column.name.toLowerCase().includes(needle));
        },
    },
    methods: {
        showAll() {
            this.toolbar.showColumns = this.columns.map((column) => column.value);
        },
        showNone() {
            this.toolbar.showColumns = [];
        },
    },
};
</script>

<style>
</style>
