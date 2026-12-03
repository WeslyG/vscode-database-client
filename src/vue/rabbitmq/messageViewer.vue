<template>
  <div class="rabbitmq-page">
    <el-form :inline="true" size="small" class="toolbar">
      <el-form-item label="Queue">
        <el-input v-model="queue" disabled class="queue-input"></el-input>
      </el-form-item>
      <el-form-item label="Count">
        <el-input-number v-model="form.count" :min="1" :max="500" controls-position="right"></el-input-number>
      </el-form-item>
      <el-form-item>
        <el-checkbox v-model="form.requeue">Requeue</el-checkbox>
      </el-form-item>
      <el-form-item>
        <el-button type="primary" :icon="Refresh" :loading="loading" @click="read">Read</el-button>
      </el-form-item>
    </el-form>
    <el-alert v-if="error" :title="error" type="error" show-icon class="message"></el-alert>
    <el-table :data="messages" stripe border size="small" height="calc(100vh - 96px)">
      <el-table-column prop="routing_key" label="Routing Key" width="160" show-overflow-tooltip></el-table-column>
      <el-table-column prop="exchange" label="Exchange" width="150" show-overflow-tooltip></el-table-column>
      <el-table-column prop="payload_bytes" label="Bytes" width="90"></el-table-column>
      <el-table-column prop="redelivered" label="Redelivered" width="110"></el-table-column>
      <el-table-column prop="payload" label="Payload" min-width="320" show-overflow-tooltip></el-table-column>
      <el-table-column label="Properties" min-width="220" show-overflow-tooltip>
        <template #default="scope">{{ JSON.stringify(scope.row.properties || {}) }}</template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script>
import { Refresh } from "@element-plus/icons-vue";
import { viewerStateMixin } from "../message/viewerStateMixin";

export default {
  components: { Refresh },
  mixins: [viewerStateMixin({ configKey: "queue", readEvent: "readRabbitMQMessages" })],
  setup() { return { Refresh }; },
  data() {
    return {
      queue: "",
      form: {
        count: 20,
        requeue: true,
      },
    };
  },
};
</script>

<style scoped>
.rabbitmq-page {
  padding: 10px;
}
.toolbar {
  margin-bottom: 8px;
}
.queue-input {
  width: 260px;
}
.message {
  margin-bottom: 8px;
}
</style>
