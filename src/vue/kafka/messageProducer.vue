<template>
  <div class="kafka-page">
    <el-form label-width="90px" size="small">
      <el-form-item label="Topic">
        <el-input v-model="topic" disabled></el-input>
      </el-form-item>
      <el-form-item label="Partition">
        <el-input v-model="form.partition" placeholder="optional"></el-input>
      </el-form-item>
      <el-form-item label="Key">
        <el-input v-model="form.key" placeholder="optional"></el-input>
      </el-form-item>
      <el-form-item label="Headers">
        <el-input type="textarea" :autosize="{ minRows: 3 }" v-model="headersText" placeholder="{&quot;source&quot;:&quot;dbclient&quot;}"></el-input>
      </el-form-item>
      <el-form-item label="Value">
        <el-input type="textarea" :autosize="{ minRows: 10 }" v-model="form.value"></el-input>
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
      topic: "",
      headersText: "{}",
      form: {
        partition: "",
        key: "",
        value: "",
      },
    };
  },
  mounted() {
    this.senderEvent.on("config", ({ topic }) => {
      this.topic = topic;
    });
    this.senderEvent.emit("route-" + this.$route.name);
  },
  methods: {
    send() {
      let headers = {};
      try {
        headers = this.headersText.trim() ? JSON.parse(this.headersText) : {};
      } catch (error) {
        this.error = `Invalid headers JSON: ${error.message}`;
        return;
      }
      this.beginSend();
      this.senderEvent.emit("sendKafkaMessage", { ...this.form, headers });
    },
  },
};
</script>

<style scoped>
.kafka-page {
  max-width: 920px;
  padding: 12px;
}
.message {
  margin-top: 8px;
}
</style>
