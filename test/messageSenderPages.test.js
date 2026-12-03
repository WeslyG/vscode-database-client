// The Kafka and RabbitMQ message pages, mounted from their .vue files.
//
// Both pages send one message and show whether it went out. That state - loading, the error, the
// "Sent: ..." line - was duplicated in each page; it is a mixin now, and this mounts both pages with
// a fake event bus to check the wiring each page still owns: its config answer, its send command and
// the Kafka headers parsing.
const assert = require("assert");
const { mount, loadModule } = require("./vueMount");

const fakeBus = () => {
    const handlers = {};
    const emitted = [];
    return {
        on(type, callback) {
            handlers[type] = callback;
            return this;
        },
        emit(type, payload) {
            emitted.push({ type, payload });
        },
        destroy() {
            this.destroyed = true;
        },
        handlers,
        emitted,
        destroyed: false,
    };
};

const openViewer = (file, bus, name) => mount(
    file,
    {},
    {
        imports: {
            getVscodeEvent: () => bus,
            Refresh: { name: "Refresh" },
            viewerStateMixin: loadModule("src/vue/message/viewerStateMixin.js", { imports: { getVscodeEvent: () => bus } }).viewerStateMixin,
        },
        globals: { $route: { name } },
        stubComponents: [
            "el-form", "el-form-item", "el-input", "el-input-number", "el-select", "el-option",
            "el-checkbox", "el-button", "el-alert", "el-table", "el-table-column", "el-icon",
        ],
    },
);

const openPage = (file, bus, name) => mount(
    file,
    {},
    {
        imports: {
            getVscodeEvent: () => bus,
            Promotion: { name: "Promotion" },
            // the real mixin, evaluated with the same fake bus
            senderStateMixin: loadModule("src/vue/message/senderStateMixin.js", { imports: { getVscodeEvent: () => bus } }).senderStateMixin,
        },
        globals: { $route: { name } },
    },
);

async function main() {
    // --- Kafka: the page asks for its topic and shows the answer
    {
        const bus = fakeBus();
        const page = openPage("src/vue/kafka/messageProducer.vue", bus, "kafkaMessageProducer");
        assert.deepStrictEqual(bus.emitted[0], { type: "route-kafkaMessageProducer", payload: undefined },
            "the page asks the host for its configuration");
        assert.strictEqual(page.vm.topic, "");
        bus.handlers["config"]({ topic: "orders" });
        assert.strictEqual(page.vm.topic, "orders", "the topic is shown and locked");
        assert.strictEqual(page.vm.loading, false, "nothing is being sent yet");
        assert.strictEqual(page.vm.error, "");
        assert.strictEqual(page.vm.success, "");
    }

    // --- Kafka: sending parses the headers, emits the command, and the answer updates the state
    {
        const bus = fakeBus();
        const page = openPage("src/vue/kafka/messageProducer.vue", bus, "kafkaMessageProducer");
        page.vm.headersText = '{"source":"dbclient"}';
        page.vm.form.partition = "0";
        page.vm.form.key = "k-1";
        page.vm.form.value = "hello";
        page.vm.send();
        assert.strictEqual(page.vm.loading, true, "the button shows work in progress");
        const sent = bus.emitted.find((entry) => entry.type === "sendKafkaMessage");
        assert.ok(sent, "the command is emitted");
        assert.deepStrictEqual(sent.payload, {
            partition: "0",
            key: "k-1",
            value: "hello",
            headers: { source: "dbclient" },
        });

        bus.handlers["sent"]({ partition: 0, offset: 12 });
        assert.strictEqual(page.vm.loading, false);
        assert.strictEqual(page.vm.error, "");
        assert.match(page.vm.success, /^Sent: /, "the answer is shown as sent");
        assert.match(page.vm.success, /"offset":12/);
    }

    // --- Kafka: broken headers are refused before anything is sent
    {
        const bus = fakeBus();
        const page = openPage("src/vue/kafka/messageProducer.vue", bus, "kafkaMessageProducer");
        page.vm.headersText = "{not json";
        page.vm.send();
        assert.strictEqual(bus.emitted.filter((entry) => entry.type === "sendKafkaMessage").length, 0,
            "nothing was sent");
        assert.match(page.vm.error, /^Invalid headers JSON: /);
        assert.strictEqual(page.vm.loading, false, "the button is not left spinning");
    }

    // --- a failure from the host replaces the previous outcome
    {
        const bus = fakeBus();
        const page = openPage("src/vue/kafka/messageProducer.vue", bus, "kafkaMessageProducer");
        page.vm.success = "Sent: old";
        bus.handlers["error"]("broker is down");
        assert.strictEqual(page.vm.error, "broker is down");
        assert.strictEqual(page.vm.success, "", "the stale success line is gone");
        assert.strictEqual(page.vm.loading, false);
    }

    // --- RabbitMQ: its own config answer and send command, the same state rules
    {
        const bus = fakeBus();
        const page = openPage("src/vue/rabbitmq/messageProducer.vue", bus, "rabbitmqMessageProducer");
        assert.deepStrictEqual(bus.emitted[0], { type: "route-rabbitmqMessageProducer", payload: undefined });
        bus.handlers["config"]({ queue: "jobs" });
        assert.strictEqual(page.vm.queue, "jobs");
        assert.strictEqual(page.vm.form.contentType, "text/plain", "the form has its defaults");
        assert.strictEqual(page.vm.form.persistent, true);

        page.vm.form.payload = "work";
        page.vm.send();
        assert.strictEqual(page.vm.loading, true);
        const sent = bus.emitted.find((entry) => entry.type === "sendRabbitMQMessage");
        assert.deepStrictEqual(sent.payload, { payload: "work", contentType: "text/plain", persistent: true });

        bus.handlers["sent"]({ ok: true });
        assert.match(page.vm.success, /^Sent: /);
        assert.strictEqual(page.vm.loading, false);
    }

    // --- leaving the page closes the event bus
    {
        const bus = fakeBus();
        const page = openPage("src/vue/kafka/messageProducer.vue", bus, "kafkaMessageProducer");
        page.app.unmount();
        assert.strictEqual(bus.destroyed, true, "the bus is destroyed on unmount");
    }

    // --- the Kafka viewer: its own config field, its own read command, the shared state
    {
        const bus = fakeBus();
        const page = openViewer("src/vue/kafka/messageViewer.vue", bus, "kafkaMessageViewer");
        assert.deepStrictEqual(bus.emitted[0], { type: "route-kafkaMessageViewer", payload: undefined });
        bus.handlers["config"]({ topic: "orders" });
        assert.strictEqual(page.vm.topic, "orders");
        assert.deepStrictEqual(page.vm.messages, []);
        assert.strictEqual(page.vm.form.startMode, "latest", "the form keeps its defaults");
        assert.strictEqual(page.vm.form.limit, 100);

        page.vm.read();
        assert.strictEqual(page.vm.loading, true);
        const read = bus.emitted.find((entry) => entry.type === "readKafkaMessages");
        assert.deepStrictEqual(read.payload, { partition: "", startMode: "latest", offset: "", limit: 100 });

        bus.handlers["messages"]([{ partition: 0, offset: 1 }]);
        assert.strictEqual(page.vm.loading, false);
        assert.strictEqual(page.vm.error, "");
        assert.strictEqual(page.vm.messages.length, 1);
        assert.strictEqual(page.vm.messages[0].offset, 1);

        bus.handlers["error"]("topic does not exist");
        assert.strictEqual(page.vm.error, "topic does not exist");
        assert.strictEqual(page.vm.loading, false);
    }

    // --- the RabbitMQ viewer: the same rules with its own field and command
    {
        const bus = fakeBus();
        const page = openViewer("src/vue/rabbitmq/messageViewer.vue", bus, "rabbitmqMessageViewer");
        bus.handlers["config"]({ queue: "jobs" });
        assert.strictEqual(page.vm.queue, "jobs");
        assert.strictEqual(page.vm.form.count, 20);
        assert.strictEqual(page.vm.form.requeue, true);

        page.vm.read();
        const read = bus.emitted.find((entry) => entry.type === "readRabbitMQMessages");
        assert.deepStrictEqual(read.payload, { count: 20, requeue: true });

        bus.handlers["messages"](null);
        assert.deepStrictEqual(page.vm.messages, [], "an empty answer is an empty table, not undefined");

        page.app.unmount();
        assert.strictEqual(bus.destroyed, true, "the bus is destroyed on unmount");
    }

    // --- both pages share the state rules instead of carrying a copy each
    {
        const fs = require("fs");
        const path = require("path");
        const { root } = require("./testSetup");
        for (const file of ["src/vue/kafka/messageProducer.vue", "src/vue/rabbitmq/messageProducer.vue"]) {
            const source = fs.readFileSync(path.join(root, file), "utf8");
            assert.match(source, /mixins: \[senderStateMixin\]/, `${file} uses the mixin`);
            assert.ok(!/success: ""/.test(source), `${file} does not declare the state itself`);
            assert.ok(!/`Sent: \$\{JSON\.stringify/.test(source), `${file} does not format the answer itself`);
        }
        for (const file of ["src/vue/kafka/messageViewer.vue", "src/vue/rabbitmq/messageViewer.vue"]) {
            const source = fs.readFileSync(path.join(root, file), "utf8");
            assert.match(source, /viewerStateMixin\(/, `${file} uses the mixin`);
            assert.ok(!/messages: \[\]/.test(source), `${file} does not declare the state itself`);
        }
    }

    console.log("messageSenderPages: config, send, headers parsing, sent/error state, unmount, shared mixin");
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
