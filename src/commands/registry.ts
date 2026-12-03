import * as vscode from "vscode";
import { Console } from "@/common/Console";
import { errorText } from "@/provider/errorText";
import type { ServiceManager } from "@/service/serviceManager";

/** What the command groups need from the extension host. */
export interface CommandDeps {
    serviceManager: ServiceManager;
    context: vscode.ExtensionContext;
}

/** A command handler: each command declares its own parameters. */
export type CommandHandler = (...args: never[]) => unknown;

export type CommandDefinition = Record<string, CommandHandler>;

function isThenable(value: unknown): value is PromiseLike<unknown> {
    return value !== null
        && (typeof value === "object" || typeof value === "function")
        && "then" in value
        && typeof value.then === "function";
}

function commandWrapper(commandDefinition: CommandDefinition, command: string): (...args: unknown[]) => unknown {
    return (...args: unknown[]) => {
        // Most handlers are async. A synchronous try/catch cannot observe a rejected
        // promise, so their failures used to vanish entirely: no notification, not
        // even an output-channel line, leaving the command looking like a no-op.
        // Return the promise so callers of executeCommand can await it too.
        try {
            // the registry only forwards whatever the command was called with
            const result = commandDefinition[command](...(args as never[]));
            if (isThenable(result)) {
                return Promise.resolve(result).catch(err => reportCommandError(err, command));
            }
            return result;
        } catch (err) {
            reportCommandError(err, command);
        }
    };
}

function reportCommandError(err: unknown, command: string) {
    // Handlers that already told the user (via Console.reportError) are only logged,
    // so a single failure does not stack up two notifications.
    if (Console.isReported(err)) {
        Console.error(`${command}: ${errorText(err)}`);
        return;
    }
    Console.reportError(err, command);
}

export function initCommand(commandDefinition: CommandDefinition): vscode.Disposable[] {

    const dispose: vscode.Disposable[] = []

    for (const command in commandDefinition) {
        if (commandDefinition.hasOwnProperty(command)) {
            dispose.push(vscode.commands.registerCommand(command, commandWrapper(commandDefinition, command)))
        }
    }

    return dispose;
}
