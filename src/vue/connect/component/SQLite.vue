<template>
  <div class="mt-5">
    <section class="sqlite-row" v-if="!sqliteState">
      <el-alert :title="$t('SQLite is not installed')" type="warning" show-icon />
      <button class="button button--primary" type="button" @click="install">
        {{ $t('Install') }} SQLite
      </button>
    </section>
    <section class="sqlite-row">
      <label class="sqlite-row__label">
        SQLite {{ $t('File Path') }}
      </label>
      <input class="sqlite-row__input field__input" placeholder="SQLite File Path" v-model="connectionOption.dbPath" />
      <button class="button button--secondary sqlite-row__action" type="button" @click="() => $emit('choose')">
        {{ $t('Choose Database File') }}
      </button>
      <button class="button button--primary sqlite-row__action" type="button" @click="() => $emit('create')">
        {{ $t('Create Database File') }}
      </button>
    </section>
  </div>
</template>

<script>
export default {
  props: ["connectionOption", "sqliteState"],
  methods: {
    install() {
      this.$emit("installSqlite");
    },
  },
};
</script>

<style scoped>
.sqlite-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}

.sqlite-row__label {
  font-weight: 700;
  min-width: 130px;
}

.sqlite-row__input {
  flex: 1 1 320px;
  min-width: 220px;
}

/* the two file actions have to read as buttons, not as stray words next to the field */
.sqlite-row__action {
  flex: 0 0 auto;
  min-width: 190px;
}
</style>
