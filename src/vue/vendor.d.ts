/**
 * Two gaps that would otherwise drown the webview type check in noise.
 *
 * `.vue` files are compiled by vue-loader, not by tsc, and CSS is handled by webpack, so tsc
 * sees both as unknown modules. Declaring them keeps the check focused on the JavaScript.
 */
declare module "*.vue" {
    import type { DefineComponent } from "vue";
    const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
    export default component;
}

declare module "*.css";

/**
 * vxe-table exports setIcon/setI18n/setLanguage at runtime, but its .d.ts does not declare
 * them: the typings re-export VxeUIExport from vxe-pc-ui, which is not installed. This
 * declares only the three calls src/vue/bootstrap/installUi.js makes.
 */
declare module "vxe-table" {
    import type { App } from "vue";

    export function setIcon(icons: Record<string, string>): void;
    export function setI18n(language: string, messages: unknown): void;
    export function setLanguage(language: string): void;

    const VXETable: {
        install(app: App): void;
        setI18n(language: string, messages: unknown): void;
        setLanguage(language: string): void;
    };
    export default VXETable;
}

/** Icons are resolved by webpack's asset loader and arrive as URLs. */
declare module "*.svg" {
    const url: string;
    export default url;
}
