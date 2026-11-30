<template>
  <div>
    <div class="inline-block mb-2 mr-10">
      <label class="inline-block w-32 mr-5 font-bold">Domain</label>
      <input class="w-64 field__input" placeholder="WORKGROUP" v-model="connectionOption.domain" />
    </div>
    <div class="block mb-2 mr-10">
      <label class="inline-block w-32 mr-5 font-bold">Show Hidden File</label>
      <el-switch v-model="connectionOption.showHidden"></el-switch>
    </div>
  </div>
</template>

<script>
export default {
  props: ["connectionOption"],
};
</script>

<style></style>
