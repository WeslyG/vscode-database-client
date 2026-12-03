// Mounts a single-file component in happy-dom, from the real .vue file.
//
// The webview pages are Vue components, and the only way to look at them was to open a panel. This
// compiles the template and the script of a component and mounts it with a DOM, so the parts that
// are props and computed values can be exercised without a window.
//
// Options-API components with a plain <script> are supported: that is what the small result
// components use. A component that imports something other than "vue" is not resolved here - the
// import stays undefined and Vue reports it as an unknown component, which is enough to check the
// markup around it.
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const { Window } = require("happy-dom");
const dom = new Window({ url: "http://localhost/" });

for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "SVGElement", "MutationObserver"]) {
    global[name] = dom[name];
}
global.window = dom.window;

const { parse, compileTemplate } = require("@vue/compiler-sfc");
const Vue = require("vue");

/** The identifier a test-injected module is bound to: the last path segment, in camel case. */
function importNameOf(specifier) {
    const parts = String(specifier).split("/").filter(Boolean);
    const last = (parts[parts.length - 1] || "").replace(/\.(js|vue|ts)$/, "");
    return last.replace(/[^A-Za-z0-9_$]/g, "_");
}

/**
 * The component definition of a .vue file: its options object plus the compiled render function.
 *
 * `options.imports` maps a module specifier to a value, for a component that imports more than vue
 * (`{ "../util/vscode": { getVscodeEvent } }`). Anything not injected is declared undefined.
 */
function loadComponent(relativePath, options = {}) {
    const filename = path.join(root, relativePath);
    const source = fs.readFileSync(filename, "utf8");
    const { descriptor, errors } = parse(source, { filename });
    if (errors && errors.length) {
        throw new Error(`${relativePath}: ${errors[0].message || errors[0]}`);
    }
    if (descriptor.scriptSetup) {
        throw new Error(`${relativePath}: <script setup> is not supported by this harness yet`);
    }

    // the options object as written, minus the imports this harness does not resolve
    const script = descriptor.script ? descriptor.script.content : "export default {}";
    const injected = options.imports || {};

    // imports other than "vue" are not resolved here: the identifiers they bring in are declared
    // undefined (or bound to an injected value), so an Options-API object that mentions one still
    // evaluates and Vue reports the component as unknown instead of the file failing to parse
    const foreignImports = [];
    for (const match of script.matchAll(/^\s*import\s+(?:\{([^}]+)\}|(\w+))\s+from\s+["']([^"']+)["'];?$/gm)) {
        if (match[3] === "vue") {
            continue;
        }
        if (match[1]) {
            for (const part of match[1].split(",")) {
                const pieces = part.trim().split(/\s+as\s+/);
                const name = (pieces[1] || pieces[0] || "").trim();
                if (name) {
                    foreignImports.push(name);
                }
            }
        } else if (match[2]) {
            foreignImports.push(match[2]);
        }
    }
    const placeholders = foreignImports
        .filter((name) => !(name in injected))
        .map((name) => `const ${name} = undefined;`)
        .join("\n");
    const bindings = Object.entries(injected)
        .map(([name, value]) => `const ${name} = injected[${JSON.stringify(name)}];`)
        .join("\n");

    // `require` inside a component resolves against the component's own directory, which is how
    // App.vue pulls in tableFilterSql
    const localRequire = (specifier) => {
        const resolved = specifier.startsWith("@/")
            ? path.join(root, "src", specifier.slice(2))
            : path.resolve(path.dirname(filename), specifier);
        return require(resolved);
    };

    const body = script
        .replace(/^\s*import\s+.*$/gm, "")
        .replace(/export\s+default\s*/, "return ");
    const component = new Function(
        "vue",
        "require",
        "injected",
        `const { reactive, computed, ref, watch, onMounted, nextTick, toRefs } = vue;
         ${placeholders}
         ${bindings}
         ${body}`
    )(Vue, localRequire, injected);

    if (descriptor.template) {
        const compiled = compileTemplate({
            source: descriptor.template.content,
            filename,
            id: "mount-test",
        });
        if (compiled.errors && compiled.errors.length) {
            throw new Error(`${relativePath}: ${compiled.errors[0].message || compiled.errors[0]}`);
        }
        const code = compiled.code
            .replace(/^\s*import\s+\{([^}]+)\}\s+from\s+["']vue["'];?$/gm, (line, names) => {
                const pairs = names.split(",")
                    .map((name) => name.trim())
                    .filter(Boolean)
                    .map((name) => name.replace(/\s+as\s+/, ": "));
                return `const { ${pairs.join(", ")} } = vue;`;
            })
            .replace(/^\s*import\s+.*$/gm, "")
            .replace(/export function render/, "function render")
            .replace(/export \{[^}]*\};?/g, "");
        const render = new Function("vue", `${code}; return render;`)(Vue);
        component.render = render;
    }
    return { component, filename };
}

/**
 * Loads a plain module from src (a mixin, a helper) with its imports injected.
 *
 * A component's mixin has to be a real object, not an undefined placeholder, so this evaluates the
 * module's own code the same way a component is evaluated.
 */
function loadModule(relativePath, options = {}) {
    const filename = path.join(root, relativePath);
    const source = fs.readFileSync(filename, "utf8");
    const injected = options.imports || {};
    const exported = [];
    for (const match of source.matchAll(/^export\s+(?:const|function|class)\s+(\w+)/gm)) {
        exported.push(match[1]);
    }
    if (!exported.length) {
        throw new Error(`${relativePath}: nothing exported, or not an export this harness understands`);
    }
    const body = source
        .replace(/^\s*import\s+.*$/gm, "")
        .replace(/^export\s+/gm, "");
    const bindings = Object.entries(injected)
        .map(([name, value]) => `const ${name} = injected[${JSON.stringify(name)}];`)
        .join("\n");
    const evaluate = new Function("injected", `${bindings}\n${body}\nreturn { ${exported.join(", ")} };`);
    return evaluate(injected);
}

/**
 * Mounts the component with the given props and returns the app, the container, the markup and the
 * component definition (so a test can call a method or a computed property with its own `this`).
 */
function mount(relativePath, props = {}, options = {}) {
    const { component } = loadComponent(relativePath, options);
    const container = document.createElement("div");
    document.body.appendChild(container);
    // props go through a parent, which is what the real page does
    const app = Vue.createApp({
        render: () => Vue.h(component, props),
    });
    for (const [name, value] of Object.entries(options.globals || {})) {
        app.config.globalProperties[name] = value;
    }
    // Element Plus components are not installed here: a page whose template uses scoped slots (the
    // table columns) needs a stub that renders the cell, or the slot is called with no props
    const passthrough = {
        render() {
            return this.$slots.default ? this.$slots.default({ row: {}, column: {}, $index: 0 }) : null;
        },
    };
    for (const name of options.stubComponents || []) {
        app.component(name, { name, ...passthrough });
    }
    app.config.warnHandler = () => {};
    app.mount(container);
    // the instance of the mounted component: methods, data and computed after mount
    const vm = app._instance?.subTree?.component?.proxy;
    return { app, container, component, vm, html: () => container.innerHTML };
}

module.exports = { loadComponent, loadModule, mount };
