"use strict";
import * as vscode from "vscode";
import format = require('date-format');

export class Console {
    /**
     * Appends to the output channel without revealing it: log() is called on
     * ordinary operations (connect, query, errors), and showing the channel there
     * pulled focus away from the editor on every action. Use show() when the user
     * explicitly asks to see the log.
     */
    public static log(value: any) {
        if (this.outputChannel == null) {
            this.outputChannel = vscode.window.createOutputChannel("Database Client");
        }
        if (value instanceof Error) {
            console.trace(value);
        }
        const begin = format('yyyy-MM-dd hh:mm:ss', new Date());
        this.outputChannel.appendLine(`${begin} ${value}`);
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
