<template>
  <Submenu
    :items="items"
    :position="{ x: position.x, y: position.y, width: 0, height: 0 }"
    :style-config="style"
    :custom-class="customClass"
    :common-class="{
      menu: $style.menu,
      menuItem: $style.menu_item,
      clickableMenuItem: $style.menu_item__clickable,
      unclickableMenuItem: $style.menu_item__unclickable
    }"
    @close="$emit('close')"
  />
</template>

<script>
import Submenu from './Submenu.vue';
import { getElementsByClassName } from '../util';

export default {
  props: {
    items: { type: Array, default: () => [] },
    x: { type: Number, default: 0 },
    y: { type: Number, default: 0 },
    customClass: { type: String, default: null },
    minWidth: { type: Number, default: 150 },
    zIndex: { type: Number, default: 2 }
  },
  emits: ['close'],
  data() {
    return {
      position: { x: this.x, y: this.y },
      style: { zIndex: this.zIndex, minWidth: this.minWidth },
      mouseListening: false
    };
  },
  mounted() {
    this.addListener();
  },
  beforeUnmount() {
    this.removeListener();
  },
  methods: {
    /**
     * Whether the event happened inside the menu.
     */
    insideMenu(target) {
      const menus = getElementsByClassName(this.$style.menu);
      const menuItems = getElementsByClassName(this.$style.menu_item);
      let el = target;
      while (
        !menus.find(m => m === el) &&
        !menuItems.find(m => m === el) &&
        el.parentElement
      ) {
        el = el.parentElement;
      }
      return { inMenu: !!menus.find(m => m === el), inItem: !!menuItems.find(m => m === el), el };
    },
    /**
     * A press outside the menu dismisses it.
     *
     * Closing on click looked right but broke control-click on macOS: one press sends
     * contextmenu and then click, so the menu was opened during contextmenu and closed by the
     * click of that same press. A press cannot do that, because the press that opens the menu
     * happens before the menu exists.
     */
    mouseDownListener(e) {
      const { inMenu } = this.insideMenu(e.target);
      if (!inMenu) {
        this.$emit('close');
      }
    },
    mouseClickListener(e) {
      const { inMenu, inItem, el } = this.insideMenu(e.target);
      const unclickableMenuItems = getElementsByClassName(
        this.$style.menu_item__unclickable
      );
      if (inItem) {
        if (e.button !== 0 || unclickableMenuItems.find(m => m === el)) {
          return;
        }
        this.$emit('close');
        return;
      }
      if (!inMenu) {
        this.$emit('close');
      }
    },
    addListener() {
      if (!this.mouseListening) {
        document.addEventListener('mousedown', this.mouseDownListener);
        document.addEventListener('click', this.mouseClickListener);
        this.mouseListening = true;
      }
    },
    removeListener() {
      if (this.mouseListening) {
        document.removeEventListener('mousedown', this.mouseDownListener);
        document.removeEventListener('click', this.mouseClickListener);
        this.mouseListening = false;
      }
    }
  },
  components: { Submenu }
};
</script>

<style module>
.menu,
.menu_item,
.menu_item__clickable,
.menu_item__unclickable {
  box-sizing: border-box;
}
</style>
