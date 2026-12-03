import { getVscodeEvent } from "../util/vscode";

/**
 * The state the Kafka and RabbitMQ viewers share: the loading flag, the error line and the rows.
 *
 * Both pages had the same three fields, the same three event handlers and the same "clear, then ask"
 * before reading. What differs is the name of the field the host fills in and the name of the read
 * command, so those are the arguments; the rest is one implementation.
 */
export function viewerStateMixin({ configKey, readEvent }) {
    return {
        data() {
            return {
                loading: false,
                error: "",
                messages: [],
            };
        },
        created() {
            this.viewerEvent = getVscodeEvent();
            this.viewerEvent
                .on("config", (config) => {
                    this[configKey] = config[configKey];
                })
                .on("messages", (rows) => {
                    this.loading = false;
                    this.error = "";
                    this.messages = rows || [];
                })
                .on("error", (message) => {
                    this.loading = false;
                    this.error = message;
                });
        },
        mounted() {
            this.viewerEvent.emit("route-" + this.$route.name);
        },
        beforeUnmount() {
            this.viewerEvent.destroy();
        },
        methods: {
            /** Clears the previous answer and asks the host for a page of messages. */
            read() {
                this.loading = true;
                this.error = "";
                this.viewerEvent.emit(readEvent, this.form);
            },
        },
    };
}
