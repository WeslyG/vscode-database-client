import { Console } from "@/common/Console";
import { Node } from "@/model/interface/node";
import { TableNode } from "@/model/main/tableNode";
import { ViewNode } from "@/model/main/viewNode";
import { NodeUtil } from "@/model/nodeUtil";
import { tlsPolicy } from "../connect/tls";
import { DumpService } from "./dumpService";
import * as vscode from "vscode";
import { spawn } from "child_process";
import { once } from "events";
import { finished, pipeline } from "stream/promises";
import { writeDumpFile } from "./dumpFile";
import * as fs from "fs";
import { Progress } from "@/common/progress";
import { TempFiles } from "@/common/tempFiles";
var commandExistsSync = require('command-exists').sync;

export class MysqlDumpService extends DumpService {

    /** An option file readable only by this user: the password must not be an argument. */
    private static writeDefaultsFile(options: { host: string; port: number | string; user: string; password: string }): string {
        return TempFiles.write("dump", [
            "[client]",
            `host=${TempFiles.optionValue(options.host)}`,
            `port=${TempFiles.optionValue(options.port)}`,
            `user=${TempFiles.optionValue(options.user)}`,
            `password=${TempFiles.optionValue(options.password)}`,
            "",
        ].join("\n"));
    }

    private static async runClient(args: string[], temporary: string, signal: AbortSignal): Promise<void> {
        signal.throwIfAborted();
        const child = spawn("mysqldump", args, { stdio: ["ignore", "pipe", "pipe"] });
        let stderr = "";
        child.stderr.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-4000); });
        const diagnostics = finished(child.stderr);
        const exit = once(child, "close").then(([code]) => {
            if (code !== 0) {
                throw new Error(`mysqldump exited with code ${code}${stderr ? `: ${stderr.trim()}` : ""}`);
            }
        });
        const stop = () => {
            if (!child.killed && child.exitCode == null && child.signalCode == null) child.kill("SIGTERM");
        };
        // stdout can close before the process does, so Stop must reach both.
        signal.addEventListener("abort", stop, { once: true });
        let written: Promise<void> | undefined;
        try {
            written = pipeline(child.stdout, fs.createWriteStream(temporary), { signal });
            await Promise.all([exit, written, diagnostics]);
            // Stop may have arrived after a clean process exit during the last flush.
            signal.throwIfAborted();
        } catch (error) {
            child.stdout.destroy();
            child.stderr.destroy();
            stop();
            // Do not unlink a file while the process or the writer still owns it.
            await Promise.allSettled([exit, written, diagnostics]);
            throw error;
        } finally {
            signal.removeEventListener("abort", stop);
        }
    }

    public async dump(node: Node, withData: boolean) {

        /**
         * https://dev.mysql.com/doc/refman/5.7/en/mysqldump.html
         */
        // An OS client may have different certificate defaults. Keep profile
        // verification, CA and mutual TLS with the configured mysql2 driver.
        if (!tlsPolicy(node).enabled && commandExistsSync('mysqldump')) {
            const folderPath = await this.triggerSave(node);
            if (folderPath) {
                NodeUtil.of(node)
                const isTable = node instanceof TableNode || node instanceof ViewNode;
                const host = node.usingSSH ? "127.0.0.1" : node.host
                const port = node.usingSSH ? NodeUtil.getTunnelPort(node.getConnectId()) : node.port;
                // The password used to be part of the command line (-p<pw>): every other
                // process on the machine could read it with ps. It goes into a temporary
                // option file that only this user can open, and the file is removed after.
                const defaultsFile = MysqlDumpService.writeDefaultsFile({ host, port, user: node.user || "", password: node.password || "" });
                const args = [`--defaults-extra-file=${defaultsFile}`];
                if (!withData) {
                    args.push("--no-data");
                }
                args.push("--skip-add-locks", String(node.schema));
                if (isTable) {
                    args.push("--skip-triggers", String(node.label));
                }
                const controller = new AbortController();
                try {
                    await Progress.run(
                        vscode.l10n.t("Dumping {0}_{1}…", node.getHost(), node.schema),
                        () => writeDumpFile(folderPath.fsPath, temporary =>
                            MysqlDumpService.runClient(args, temporary, controller.signal)),
                        { delayMs: 300, cancellable: true, onCancel: () => controller.abort() },
                    );
                } catch (error) {
                    if (!controller.signal.aborted) Console.reportError(error, "Backup failed");
                    return;
                } finally {
                    TempFiles.remove(defaultsFile);
                }
                vscode.window.showInformationMessage(vscode.l10n.t(`Backup {0}_{1} success!`, node.getHost(), node.schema),
                    'open').then(action => {
                    if (action == 'open') {
                        vscode.commands.executeCommand('vscode.open', vscode.Uri.file(folderPath.fsPath));
                    }
                });
            }
            return;
        }

        return super.dump(node, withData);
    }

}