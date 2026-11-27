"use strict";
import * as vscode from "vscode";
import * as dateFormat from 'date-format';
import { Global } from "./global";
import { ConfigKey } from "./constants";

/** How much of its own work AirDB writes to the output channel. */
export type LogLevel = "off" | "error" | "info" | "debug";

const LEVEL_ORDER: Record<LogLevel, number> = { off: 0, error: 1, info: 2, debug: 3 };

export class Console {
    /**
     * Appends to the output channel without revealing it: log() is called on
     * ordinary operations (connect, query, errors), and showing the channel there
     * pulled focus away from the editor on every action. Use show() when the user
     * explicitly asks to see the log.
     */
    public static log(value: any) {
        Console.write("error", value);
    }

    /** What AirDB is doing: connect, query, expand. Visible at info and above. */
    public static info(value: any) {
        Console.write("info", value);
    }

    /** Per-call detail for when something does not work. Visible only at debug. */
    public static debug(value: any) {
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

    private static write(level: Exclude<LogLevel, "off">, value: any) {
        if (LEVEL_ORDER[Console.level()] < LEVEL_ORDER[level]) {
            return;
        }
        if (this.outputChannel == null) {
            this.outputChannel = vscode.window.createOutputChannel("Database Client");
        }
        if (value instanceof Error) {
            console.trace(value);
        }
        const begin = dateFormat.asString('yyyy-MM-dd hh:mm:ss', new Date());
        const tag = level == "debug" ? "DEBUG" : level == "info" ? "INFO" : "ERROR";
        this.outputChannel.appendLine(`${begin} ${tag} ${value}`);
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
    public static reportError(error: any, prefix?: string) {
        const message = error?.message || String(error);
        if (error && typeof error === 'object') {
            if (error[Console.REPORTED]) {
                return;
            }
            try {
                error[Console.REPORTED] = true;
            } catch (ignored) {
                // frozen error object; showing it twice is better than crashing
            }
        }
        vscode.window.showErrorMessage(prefix ? `${prefix}: ${message}` : message);
        Console.log(error instanceof Error ? error : message);
    }

    /** True when reportError already showed this error to the user. */
    public static isReported(error: any): boolean {
        return !!(error && typeof error === 'object' && error[Console.REPORTED]);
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
