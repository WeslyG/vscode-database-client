<template>
  <router-view></router-view>
</template>

<script>
import { getVscodeEvent } from "./util/vscode"

const vscodeEvent = getVscodeEvent()

export default {
  name: "App",
  mounted() {
    // 监听语言
    vscodeEvent.on("syncState", (state) => {
      let locale = 'en'
      if (state.lang == 'zh-cn' || state.lang == 'zh-tw') {
        locale = 'zh'
      } else {
        locale = state.lang
      }
      this.$i18n.locale = locale
    }).on("route", (path) => {
      // console.log('onRoute', path)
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
