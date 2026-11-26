// A real DOM for the webview components, so clicks and keys can be tested without a browser.
// happy-dom is only a test dependency; nothing here ships with the extension.
const { Window } = require("happy-dom");

function createDom() {
    const window = new Window({ url: "https://localhost/" });
    const globals = {
        window,
        document: window.document,
        navigator: window.navigator,
        HTMLElement: window.HTMLElement,
        SVGElement: window.SVGElement,
        Element: window.Element,
        Node: window.Node,
        Event: window.Event,
        MouseEvent: window.MouseEvent,
        KeyboardEvent: window.KeyboardEvent,
        CustomEvent: window.CustomEvent,
        getComputedStyle: window.getComputedStyle.bind(window),
        requestAnimationFrame: (callback) => setTimeout(callback, 0),
        cancelAnimationFrame: (handle) => clearTimeout(handle),
    };
    const previous = {};
    for (const [name, value] of Object.entries(globals)) {
        previous[name] = global[name];
        global[name] = value;
    }
    return {
        window,
        document: window.document,
        restore() {
            for (const [name, value] of Object.entries(previous)) {
                if (value === undefined) {
                    delete global[name];
                } else {
                    global[name] = value;
                }
            }
            return window.happyDOM.close();
        },
    };
}

module.exports = { createDom };
