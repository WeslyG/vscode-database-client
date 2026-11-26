// Compiles a Vue single file component the way webpack does, then mounts it in happy-dom.
// The component is the real one from src/vue, not a copy, so a broken template fails here.
const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");
const { parse, compileScript, compileTemplate } = require("@vue/compiler-sfc");

const root = path.resolve(__dirname, "../..");
const cache = new Map();

function compileSfc(file) {
    if (cache.has(file)) {
        return cache.get(file);
    }
    const source = fs.readFileSync(file, "utf-8");
    const { descriptor, errors } = parse(source, { filename: file });
    if (errors.length) {
        throw new Error(`cannot parse ${file}: ${errors[0].message}`);
    }
    const id = Buffer.from(file).toString("hex").slice(0, 8);
    const script = compileScript(descriptor, { id });
    const template = compileTemplate({
        source: descriptor.template.content,
        filename: file,
        id,
        compilerOptions: { bindingMetadata: script.bindings },
    });
    if (template.errors.length) {
        throw new Error(`cannot compile ${file}: ${template.errors[0].message || template.errors[0]}`);
    }

    // Options API component: take the exported object, attach the compiled render function
    const code = `
${script.content.replace("export default", "const __component =")}
${template.code.replace("export function render", "function render")}
__component.render = render;
export default __component;
`;
    const transformed = esbuild.transformSync(code, { loader: "js", format: "cjs", target: "node18" });
    const compiled = transformed.code;
    cache.set(file, compiled);
    return compiled;
}

/**
 * Mounts an SFC in the given container and returns the app plus a log of what the webview
 * posted. `acquireVsCodeApi` is faked here because the component calls it on import.
 */
async function mount(relativeFile, container) {
    const file = path.join(root, relativeFile);
    const posted = [];

    global.acquireVsCodeApi = () => ({
        postMessage(message) {
            posted.push(message);
            return true;
        },
        getState() {
            return undefined;
        },
        setState() {},
    });

    const compiled = compileSfc(file);
    // evaluate the compiled component with the module wrapper it expects
    const module = { exports: {} };
    const fn = new Function("module", "exports", "require", compiled);
    const localRequire = (request) => {
        if (request === "vue") {
            return require("vue");
        }
        return require(request);
    };
    fn(module, module.exports, localRequire);

    const { createApp, nextTick } = require("vue");
    const app = createApp(module.exports.default);
    app.mount(container);
    await nextTick();
    await nextTick();

    return {
        app,
        posted,
        /** messages of one type, newest last */
        messages(type) {
            return posted.filter((message) => message.type === type);
        },
        last(type) {
            const found = this.messages(type);
            return found[found.length - 1];
        },
        /** delivers a message from the extension, as the panel would */
        async receive(message) {
            const event = new window.Event("message");
            event.data = message;
            window.dispatchEvent(event);
            // the component listens through window.addEventListener("message", ...)
            await nextTick();
        },
        async tick() {
            await nextTick();
        },
    };
}

module.exports = { mount, compileSfc, root };
