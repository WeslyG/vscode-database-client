"use strict";
import * as vscode from "vscode";
import * as dateFormat from 'date-format';
import { Global } from "./global";
import { ConfigKey } from "./constants";

/** How much of its own work AirDB writes to the output channel. */
type LogLevel = "off" | "error" | "info" | "debug";

const LEVEL_ORDER: Record<LogLevel, number> = { off: 0, error: 1, info: 2, debug: 3 };

const DIAGNOSTIC_CODES = new Set([
    "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EACCES", "ENOENT", "ENOSPC",
    "ELOGIN", "EREQUEST", "ETIMEOUT", "ECANCEL", "PROTOCOL_CONNECTION_LOST",
    "ERR_SQLITE_ERROR", "SQLITE_ERROR", "SQLITE_CONSTRAINT", "SQLITE_BUSY", "SQLITE_LOCKED",
    "ER_PARSE_ERROR", "ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR", "ER_DUP_ENTRY", "ER_ACCESS_DENIED_ERROR",
]);

export class Console {
    /**
     * Something went wrong and nobody is telling the user about it in a dialog.
     *
     * It used to be called log(), which read like "write a line" while writing at error level:
     * ordinary operations were logged as failures and the error channel became noise. The name
     * says what the level is now.
     */
    public static error(value: unknown) {
        Console.write("error", value);
    }

    /** What AirDB is doing: connect, query, expand. Visible at info and above. */
    public static info(value: unknown) {
        Console.write("info", value);
    }

    /** Per-call detail for when something does not work. Visible only at debug. */
    public static debug(value: unknown) {
        Console.write("debug", value);
    }

    /**
     * The log level comes from the dbclient-config.logLevel setting and is off by
     * default, so a normal session writes nothing. Reading it on every line keeps
     * the change effective without a restart.
     */
    public static level(): LogLevel {
        try {
            const configured = Global.getConfig<string>(ConfigKey.LOG_LEVEL, "off") as LogLevel;
            return configured in LEVEL_ORDER ? configured : "off";
        } catch (error) {
            // before the extension context exists there is nothing to read
            return "off";
        }
    }

    /**
     * Driver messages and stacks can echo statements, bind values and login URLs.
     * Only emit known diagnostic identifiers, even for debug and Show Details.
     */
    public static errorCode(error: unknown): string {
        const code = (error as { code?: unknown })?.code;
        // SQLSTATE, numeric server codes and Oracle codes have bounded formats.
        if (typeof code === "number" && Number.isSafeInteger(code) && Math.abs(code) < 1_000_000) return String(code);
        if (typeof code === "string" && (DIAGNOSTIC_CODES.has(code) || /^(?:\d{2}[A-Z0-9]{3}|\d{1,6}|ORA-\d{5})$/.test(code))) {
            return code;
        }
        return "UNKNOWN";
    }

    private static write(level: Exclude<LogLevel, "off">, value: unknown, force = false) {
        if (!force && LEVEL_ORDER[Console.level()] < LEVEL_ORDER[level]) {
            return;
        }
        if (typeof value !== "string") value = Console.errorCode(value);
        const begin = dateFormat.asString('yyyy-MM-dd hh:mm:ss', new Date());
        const tag = level == "debug" ? "DEBUG" : level == "info" ? "INFO" : "ERROR";
        Console.appendLine(`${begin} ${tag} ${value}`);
    }

    /**
     * Logs the data around a call at debug level: sizes, paths, options. A bare message like
     * "upload failed" is not enough to tell why, and printing objects into the message made
     * every line unreadable.
     */
    public static detail(label: string, data: unknown) {
        if (Console.level() !== "debug") {
            return;
        }
        let rendered: string;
        try {
            rendered = typeof data === "string" ? data : JSON.stringify(data, (_key, value) => {
                if (value instanceof Error) {
                    return { code: Console.errorCode(value) };
                }
                if (Buffer.isBuffer(value)) {
                    return `<${value.length} bytes>`;
                }
                return value;
            });
        } catch (error) {
            rendered = "[unavailable]";
        }
        Console.write("debug", `${label}: ${rendered}`);
    }

    /**
     * Times a block and logs how long it took: "list /home took 812ms". Written at info level
     * with the result, so a debug session shows what was slow without extra instrumentation.
     */
    public static span(label: string) {
        const started = Date.now();
        return {
            done(detail?: string) {
                Console.write("info", `${label} took ${Date.now() - started}ms${detail ? ` (${detail})` : ""}`);
            },
            failed(error: unknown) {
                Console.write("error", `${label} failed after ${Date.now() - started}ms: ${Console.errorCode(error)}`);
            },
        };
    }

    private static appendLine(line: string) {
        if (this.outputChannel == null) {
            this.outputChannel = vscode.window.createOutputChannel("Database Client");
        }
        this.outputChannel.appendLine(line);
    }

    /** Reveals the output channel. Only for an explicit "show log" request. */
    public static show() {
        if (this.outputChannel == null) {
            this.outputChannel = vscode.window.createOutputChannel("Database Client");
        }
        this.outputChannel.show(true);
    }

    /**
     * Shows an error to the user and marks it as reported, so an outer handler
     * (notably the command wrapper) does not pop up a second notification for the
     * same failure.
     */
    public static reportError(error: unknown, prefix?: string) {
        const message = (error as { message?: string })?.message || String(error);
        if (error && typeof error === 'object') {
            const marked = error as { [Console.REPORTED]?: boolean };
            if (marked[Console.REPORTED]) {
                return;
            }
            try {
                marked[Console.REPORTED] = true;
            } catch (ignored) {
                // frozen error object; showing it twice is better than crashing
            }
        }
        const title = prefix ? `${prefix}: ${message}` : message;
        Console.write("error", `Reported failure: ${Console.errorCode(error)}`, true);
        // Keep the driver's actionable description in the notification only.
        // VS Code returns a thenable; a stub in a test may return nothing at all
        Promise.resolve(vscode.window.showErrorMessage(title, vscode.l10n.t("Show Details"))).then((choice) => {
            if (choice) {
                Console.show();
            }
        }, () => undefined);
    }

    /** True when reportError already showed this error to the user. */
    public static isReported(error: unknown): boolean {
        return !!(error && typeof error === 'object' && (error as { [Console.REPORTED]?: boolean })[Console.REPORTED]);
    }

    private static readonly REPORTED = Symbol.for('dbclient.errorReported');

    public static ling(){
        if (this.outputChannel == null) {
            this.outputChannel = vscode.window.createOutputChannel("Database Client");
        }
        this.outputChannel.appendLine("-----------------------------------------------------------------------------------------");
    }

    private static outputChannel: vscode.OutputChannel;
}
