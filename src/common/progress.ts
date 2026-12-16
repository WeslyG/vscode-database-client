import * as vscode from "vscode";
import { Console } from "./Console";

/** What a running task can say about itself while it works. */
export interface ProgressReporter {
    /** A line under the title: "12 MB / 240 MB, 18 MB/s, 12s left". */
    report(message: string, increment?: number): void;
}

export interface ProgressOptions {
    /** Use a fixed operation name when the visible title contains connection or query data. */
    logLabel?: string;
    /**
     * Show the notification only if the task is still running after this many milliseconds.
     * A query that answers in 40ms must not flash a spinner; a 300 MB download must show.
     */
    delayMs?: number;
    /** Only when the work can actually be stopped; a button that does nothing is a lie. */
    cancellable?: boolean;
    /** Called when the user presses Cancel; the task itself has to stop. */
    onCancel?: () => void;
}

/**
 * Progress for anything that can take a while.
 *
 * Notifications appear on the right, next to the errors, which is where the user looks for
 * "what is happening". Everything here is also written to the log with its duration, so a
 * slow operation can be found afterwards without watching the screen.
 */
export class Progress {

    /**
     * Runs `task` under a notification titled `title`.
     *
     * The reporter is valid from the first millisecond even when the notification is delayed:
     * the last message is shown as soon as the notification appears, so nothing is lost. The
     * task runs exactly once.
     */
    public static async run<T>(
        title: string,
        task: (report: ProgressReporter) => Promise<T> | T,
        options: ProgressOptions = {},
    ): Promise<T> {
        const label = options.logLabel ?? title;
        const span = Console.span(label);
        const delayMs = options.delayMs ?? 0;
        let finished = false;
        let progress: vscode.Progress<{ message?: string; increment?: number }> | undefined;
        let lastMessage: string | undefined;
        let lastIncrement: number | undefined;

        const reporter: ProgressReporter = {
            report(message: string, increment?: number) {
                lastMessage = message;
                lastIncrement = increment;
                progress?.report({ message, increment });
            },
        };

        let settleNotification: () => void = () => undefined;
        const taskFinished = new Promise<void>((resolve) => { settleNotification = resolve; });

        // the notification lives only while the task does; starting it late is what keeps
        // fast operations from flashing
        const notification = (async () => {
            if (delayMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, delayMs));
            }
            if (finished) {
                return;
            }
            Console.debug(`progress: ${label} is still running, showing it`);
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title,
                cancellable: options.cancellable === true,
            }, (reported, token) => {
                progress = reported;
                if (lastMessage !== undefined) {
                    reported.report({ message: lastMessage, increment: lastIncrement });
                }
                if (options.onCancel) {
                    token.onCancellationRequested(() => options.onCancel?.());
                }
                return taskFinished;
            });
        })().catch((error) => {
            // a progress notification that fails must never fail the work it describes
            Console.debug(`progress: ${label} notification failed: ${Console.errorCode(error)}`);
        });

        try {
            const result = await task(reporter);
            span.done();
            return result;
        } catch (error) {
            span.failed(error);
            throw error;
        } finally {
            finished = true;
            settleNotification();
            void notification;
        }
    }

    /**
     * The same, for a task that reports bytes: the message is built here so every transfer
     * reads the same way ("48.2 MB / 240 MB, 12.4 MB/s, 16s left").
     */
    public static runTransfer<T>(
        title: string,
        task: (report: (done: number, total: number) => void) => Promise<T>,
        options: ProgressOptions = {},
    ): Promise<T> {
        const started = Date.now();
        return Progress.run(title, (report) => task((done, total) => {
            const elapsed = Math.max((Date.now() - started) / 1000, 0.001);
            const speed = done / elapsed;
            const percent = total > 0 ? Math.min((done / total) * 100, 100) : 0;
            const parts = [total > 0 ? `${formatBytes(done)} / ${formatBytes(total)}` : formatBytes(done)];
            if (speed > 0) {
                parts.push(`${formatBytes(speed)}/s`);
                if (total > 0) {
                    parts.push(`${Math.ceil(Math.max((total - done) / speed, 0))}s left`);
                }
            }
            report.report(parts.join(", "), percent);
        }), options);
    }
}

export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) {
        return "0 B";
    }
    const units = ["B", "KB", "MB", "GB", "TB"];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
    }
    return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
