<template>
  <router-view></router-view>
</template>

<script>
import { getVscodeEvent } from "./util/vscode"
import { resolveLocale } from './i18n/locale'

const vscodeEvent = getVscodeEvent()

export default {
  name: "App",
  mounted() {
    vscodeEvent.on("syncState", (state) => {
      this.$i18n.locale.value = resolveLocale(state.lang)
    }).on("route", (path) => {
      if (this.$route.name == path) {
        vscodeEvent.emit("route-" + this.$route.name)
      } else {
        this.$router.push("/" + path)
      }
    })
    vscodeEvent.emit("init")
  },
  unmounted() {
    vscodeEvent.destroy()
  },
}
</script>
