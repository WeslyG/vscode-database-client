<template>
  <div class="rabbitmq-page">
    <el-form label-width="100px" size="small">
      <el-form-item label="Queue">
        <el-input v-model="queue" disabled></el-input>
      </el-form-item>
      <el-form-item label="Content Type">
        <el-input v-model="form.contentType"></el-input>
      </el-form-item>
      <el-form-item label="Persistent">
        <el-switch v-model="form.persistent"></el-switch>
      </el-form-item>
      <el-form-item label="Payload">
        <el-input type="textarea" :autosize="{ minRows: 10 }" v-model="form.payload"></el-input>
      </el-form-item>
      <el-form-item>
        <el-button type="primary" :icon="Promotion" :loading="loading" @click="send">Send</el-button>
      </el-form-item>
    </el-form>
    <el-alert v-if="error" :title="error" type="error" show-icon class="message"></el-alert>
    <el-alert v-if="success" :title="success" type="success" show-icon class="message"></el-alert>
  </div>
</template>

<script>
import { Promotion } from "@element-plus/icons-vue";
import { senderStateMixin } from "../message/senderStateMixin";

export default {
  components: { Promotion },
  mixins: [senderStateMixin],
  setup() { return { Promotion }; },
  data() {
    return {
      queue: "",
      form: {
        payload: "",
        contentType: "text/plain",
        persistent: true,
      },
    };
  },
  mounted() {
    this.senderEvent.on("config", ({ queue }) => {
      this.queue = queue;
    });
    this.senderEvent.emit("route-" + this.$route.name);
  },
  methods: {
    send() {
      this.beginSend();
      this.senderEvent.emit("sendRabbitMQMessage", this.form);
    },
  },
};
</script>

<style scoped>
.rabbitmq-page {
  max-width: 920px;
  padding: 12px;
}
.message {
  margin-top: 8px;
}
</style>
