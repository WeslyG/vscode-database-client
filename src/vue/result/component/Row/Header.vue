<template>
  <el-tooltip class="item" effect="dark" :content="getTip(column, scope.column)" placement="left-start">
    <div>
      <span>
        <span v-if="column && column.nullable != 'YES'" style="color: #f94e4e; position: relative; top: .2em;">
          *
        </span>
        <span class="column-name">
          {{ scope.column.title }}<br />
        </span>
      </span>
      <span class="column-type" v-if="column">
        {{ column.type }}
      </span>
    </div>
  </el-tooltip>
</template>

<script>
export default {
  // the metadata of this very column: it used to be looked up by the column's position in the
  // visible list, so hiding one column moved every type and comment one column to the left
  props: ["scope", "column"],
  methods: {
    getTip(column, scopeColumn) {
      if (!column || !column.comment) return scopeColumn.title;
      return column.comment;
    },
  },
};
</script>

<style>
</style>
