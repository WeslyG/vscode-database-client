import { getVscodeEvent } from "../util/vscode";

/**
 * The "Sent / failed" state the Kafka and RabbitMQ message pages show under their form.
 *
 * Both pages had the same data fields, the same two event handlers and the same three resets before
 * sending - a copy each, and the copies drifted the moment one page gained a field. The event bus is
 * opened here, so a page only wires its own "config" answer and emits its own send command.
 */
export const senderStateMixin = {
    data() {
        return {
            loading: false,
            error: "",
            success: "",
        };
    },
    created() {
        this.senderEvent = getVscodeEvent();
        this.senderEvent
            .on("sent", (result) => {
                this.loading = false;
                this.error = "";
                this.success = `Sent: ${JSON.stringify(result)}`;
            })
            .on("error", (message) => {
                this.loading = false;
                this.success = "";
                this.error = message;
            });
    },
    beforeUnmount() {
        this.senderEvent.destroy();
    },
    methods: {
        /** Clears the previous outcome and shows the button as busy until an answer arrives. */
        beginSend() {
            this.loading = true;
            this.error = "";
            this.success = "";
        },
    },
};
