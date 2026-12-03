// The command registry: every command goes through a wrapper that has to report failures.
//
// Handlers are mostly async. A synchronous try/catch around an async handler cannot see a rejected
// promise, and that is how command failures used to vanish - no notification, not even an output
// line, so a command looked like a no-op. These cases are the four outcomes of the wrapper and the
// rule that one failure is reported once.
const assert = require("assert");
const { requireTs, vscodeStub } = require("./testSetup");

const { initCommand } = requireTs("src/commands/registry.ts");
const { Console } = requireTs("src/common/Console.ts");

// the stub's dialog is the only observable side of reportError
const notifications = [];
const originalShowErrorMessage = vscodeStub.window.showErrorMessage;
vscodeStub.window.showErrorMessage = (message) => {
    notifications.push(String(message));
    return Promise.resolve(undefined);
};

const registered = [];
const originalRegisterCommand = vscodeStub.commands.registerCommand;
vscodeStub.commands.registerCommand = (command, handler) => {
    registered.push({ command, handler });
    return { dispose: () => registered.splice(registered.indexOf(command), 1) };
};

const handlerOf = (definition, name) => {
    registered.length = 0;
    initCommand({ [name]: definition });
    return registered[0].handler;
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function main() {
    // --- a synchronous handler passes its value through
    {
        const handler = handlerOf(() => "done", "test.sync");
        assert.strictEqual(handler(), "done");
    }

    // --- an async handler resolves with its value
    {
        const handler = handlerOf(async () => "async done", "test.async");
        assert.strictEqual(await handler(), "async done");
    }

    // --- a rejected promise is reported, and the caller does not get an unhandled rejection
    {
        notifications.length = 0;
        const failure = new Error("the connection is gone");
        const handler = handlerOf(async () => {
            throw failure;
        }, "test.reject");
        const returned = handler();
        assert.strictEqual(typeof returned.then, "function", "the wrapper returns the promise");
        await returned;
        await settle();
        assert.strictEqual(notifications.length, 1, "the person sees one message");
        assert.match(notifications[0], /test\.reject: the connection is gone/, "and it names the command");
        assert.strictEqual(Console.isReported(failure), true, "the error is marked as reported");
    }

    // --- a synchronous throw is reported too
    {
        notifications.length = 0;
        const failure = new Error("no active editor");
        const handler = handlerOf(() => {
            throw failure;
        }, "test.throw");
        assert.strictEqual(handler(), undefined, "a throwing handler returns nothing");
        await settle();
        assert.strictEqual(notifications.length, 1);
        assert.match(notifications[0], /test\.throw: no active editor/);
    }

    // --- a handler that already told the user is not reported twice
    {
        notifications.length = 0;
        const failure = new Error("already shown");
        const handler = handlerOf(async () => {
            Console.reportError(failure, "handler");
            throw failure;
        }, "test.reported");
        await handler();
        await settle();
        assert.strictEqual(notifications.length, 1, "the handler's own message is the only one");
    }

    // --- a thenable that is not a promise is treated as one
    {
        notifications.length = 0;
        const handler = handlerOf(() => ({ then: (resolve) => resolve("thenable") }), "test.thenable");
        assert.strictEqual(await handler(), "thenable");
        assert.strictEqual(notifications.length, 0);
    }

    // --- initCommand registers one disposable per command
    {
        registered.length = 0;
        const disposables = initCommand({
            "test.one": () => 1,
            "test.two": () => 2,
        });
        assert.deepStrictEqual(registered.map((entry) => entry.command), ["test.one", "test.two"]);
        assert.strictEqual(disposables.length, 2);
        for (const disposable of disposables) {
            disposable.dispose();
        }
    }

    vscodeStub.window.showErrorMessage = originalShowErrorMessage;
    vscodeStub.commands.registerCommand = originalRegisterCommand;
    console.log("commandRegistry: sync, async, rejected, thrown, already-reported, thenable, registration");
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
