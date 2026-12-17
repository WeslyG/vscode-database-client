import { writeDumpFile } from "../dump/dumpFile";
import { sessionKey } from "@/service/sessionKey";
import * as vscode from "vscode";
import { FieldInfo } from "@/common/typeDef";
import * as fs from "fs";
import { Console } from "../../common/Console";
import { Progress, ProgressReporter } from "../../common/progress";
import { ExportContext, ExportRows, ExportType } from "./exportContext";
import { ConnectionManager } from "../connectionManager";
import { QueryRunner } from "../connect/queryRunner";
import { DatabaseType } from "@/common/constants";

/**
 * Writing a result set to a file.
 *
 * It used to run its own notification, fetch the rows through `connection.query` with no bound,
 * and resolve before the file was written - so the webview hid its dialog while the export was
 * still going, a dead server left the notification spinning for ever, and there was no way to
 * stop a 500 MB write. The query now goes through the one runner every statement goes through,
 * the notification is the shared one, and a cancelled export removes the half-written file
 * instead of leaving a file that looks complete.
 */
export class ExportService {

    public async export(context: ExportContext): Promise<unknown> {
        const randomFileName = `${new Date().getTime()}.${context.type}`;
        const filePath = await vscode.window.showSaveDialog({
            saveLabel: "Select export file path",
            defaultUri: vscode.Uri.file(randomFileName),
            filters: { 'file': [context.type] },
        });
        if (!filePath) {
            return undefined;
        }
        context.exportPath = filePath.fsPath;
        if (context.withOutLimit) {
            context.sql = context.sql.replace(/\blimit\s.+/gi, "");
        }

        const connectionKey = sessionKey(context.dbOption);
        let cancelled = false;
        let running = false;
        try {
            await Progress.run(
                vscode.l10n.t("Exporting to {0}", context.type),
                async (report) => {
                    report.report(vscode.l10n.t("Running the query…"));
                    const connection = await ConnectionManager.getConnection(context.dbOption);
                    // the same bound and the same stop as a statement typed in the editor
                    if (cancelled) throw new Error("Cancelled by the user");
                    running = true;
                    const outcome = await QueryRunner.run<ExportRows>(connection, context.sql, { connectionKey, userInitiated: true })
                        .finally(() => { running = false; });
                    if (cancelled) {
                        throw new Error("Cancelled by the user");
                    }
                    const rows = (outcome.rows || []) as ExportRows;
                    const fields = outcome.fields || [];
                    if (!Array.isArray(rows)) {
                        throw new Error("The statement did not return rows to export.");
                    }
                    report.report(vscode.l10n.t("Writing {0} row(s)…", rows.length));
                    await writeDumpFile(context.exportPath, async temporary => {
                        await this.writeFile({ ...context, exportPath: temporary }, rows, fields, () => cancelled, report);
                        if (cancelled) throw new Error("Cancelled by the user");
                    });
                    context.rows = rows;
                    context.fields = fields;
                },
                {
                    delayMs: 500,
                    cancellable: true,
                    onCancel: () => {
                        cancelled = true;
                        // the query is the slow part: stop it the same way the grid's Stop does
                        if (running) QueryRunner.cancel(connectionKey);
                    },
                },
            );
        } catch (error) {
            if (cancelled) {
                vscode.window.showInformationMessage(vscode.l10n.t("Export cancelled; the partial file was removed."));
                Console.info(`export ${context.type} cancelled by the user`);
                return undefined;
            }
            Console.reportError(error, 'Export failed');
            return undefined;
        }

        vscode.window.showInformationMessage(`export ${context.type} success, path is ${context.exportPath}!`, 'Open').then(action => {
            if (action) {
                vscode.commands.executeCommand('vscode.open', vscode.Uri.file(context.exportPath));
            }
        });
        Console.info(`export ${context.type}: ${context.rows?.length ?? 0} row(s) written to ${context.exportPath}`);
        return undefined;
    }

    private async writeFile(
        context: ExportContext,
        rows: ExportRows,
        fields: FieldInfo[],
        isCancelled: () => boolean,
        report: ProgressReporter,
    ): Promise<void> {
        const filePath = context.exportPath;
        switch (context.type) {
            case ExportType.excel:
                await this.exportByNodeXlsx(filePath, fields, rows);
                report.report(vscode.l10n.t("{0} row(s) written", rows.length));
                return;
            case ExportType.csv:
                await this.writeText(filePath, rows, isCancelled, report, (row) => {
                    let line = "";
                    for (const key in row) {
                        line += `${row[key] != null ? row[key] : ''},`;
                    }
                    return line.replace(/.$/, "");
                });
                return;
            case ExportType.json:
                await this.writeText(filePath, rows, isCancelled, report, null, context.dbOption.dbType === DatabaseType.MONGO_DB);
                return;
            case ExportType.sql:
                await this.writeText(filePath, rows, isCancelled, report, (row) => {
                    let columns = "";
                    let values = "";
                    for (const key in row) {
                        columns += `${key},`;
                        values += `${row[key] != null ? `'${row[key]}'` : 'null'},`;
                    }
                    return `insert into ${context.table}(${columns.replace(/.$/, '')}) values(${values.replace(/.$/, '')});`;
                });
                return;
        }
    }

    /**
     * Writes row by row through a stream, checking the stop flag between rows: a write that
     * cannot be stopped is the same lie as a Stop button that does nothing.
     */
    private async writeText(
        filePath: string,
        rows: ExportRows,
        isCancelled: () => boolean,
        report: ProgressReporter,
        lineOf: ((row: Record<string, unknown>) => string) | null,
        dropObjectId = false,
    ): Promise<void> {
        const stream = fs.createWriteStream(filePath, { encoding: "utf8" });
        // Even when a write callback rejects, the stream emits its own error.
        // Wait through close before either publishing or removing the temporary.
        let failure: Error | undefined;
        stream.on("error", error => { failure ??= error; });
        const closed = new Promise<void>(resolve => stream.once("close", resolve));
        const write = (chunk: string) => new Promise<void>((resolve, reject) => {
            stream.write(chunk, (error) => (error ? reject(error) : resolve()));
        });
        try {
            if (!lineOf) {
                // JSON is one document, not lines: a row-by-row stream would be a different
                // format. It is still one write per chunk of rows, and it can still be stopped.
                await write("[");
                for (let index = 0; index < rows.length; index++) {
                    if (isCancelled()) {
                        throw new Error("Cancelled by the user");
                    }
                    const row = rows[index];
                    const text = JSON.stringify(row, (k, value: unknown) => {
                        // mongo's ObjectID wrapper is a string here, not a value: exporting it
                        // would put "ObjectID(...)" into a JSON file that no tool can read back
                        if (dropObjectId && typeof value === "string" && value.indexOf("ObjectID") != -1) {
                            return undefined;
                        }
                        if (typeof value === "bigint") return String(value);
                        return value === undefined ? null : value;
                    }, 2);
                    await write(`${index ? "," : ""}${text}`);
                    if (index % 500 === 0) {
                        report.report(vscode.l10n.t("{0} of {1} row(s)", index, rows.length));
                    }
                }
                await write("]");
            } else {
                for (let index = 0; index < rows.length; index++) {
                    if (isCancelled()) {
                        throw new Error("Cancelled by the user");
                    }
                    await write(`${lineOf(rows[index])}\n`);
                    if (index % 500 === 0) {
                        report.report(vscode.l10n.t("{0} of {1} row(s)", index, rows.length));
                    }
                }
            }
        } finally {
            stream.end();
            await closed;
        }
        if (failure) throw failure;
        if (!stream.writableFinished) throw new Error(vscode.l10n.t("Save failed"));
    }

    private async exportByNodeXlsx(filePath: string, fields: FieldInfo[], rows: ExportRows) {
        const nodeXlsx = await import('@/bin/node-xlsx');
        fs.writeFileSync(filePath, nodeXlsx.build([{
            name: "sheet1",
            data: [
                fields.map((field) => field.name),
                ...rows.map((row) => {
                    const values: unknown[] = [];
                    for (const key in row) {
                        values.push(typeof row[key] === "bigint" ? String(row[key]) : row[key]);
                    }
                    return values;
                })
            ]
        }]), "binary");
    }
}
