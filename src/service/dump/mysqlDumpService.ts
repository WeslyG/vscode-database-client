import { Console } from "@/common/Console";
import { Node } from "@/model/interface/node";
import { TableNode } from "@/model/main/tableNode";
import { ViewNode } from "@/model/main/viewNode";
import { NodeUtil } from "@/model/nodeUtil";
import { DumpService } from "./dumpService";
import * as vscode from "vscode";
import { spawn, ChildProcess } from "child_process";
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

    /** A cancelled dump must not leave a file that looks complete. */
    private static removeFile(file: string): void {
        TempFiles.remove(file);
    }

    public async dump(node: Node, withData: boolean) {

        /**
         * https://dev.mysql.com/doc/refman/5.7/en/mysqldump.html
         */
        if (commandExistsSync('mysqldump')) {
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
                let child: ChildProcess | undefined;
                try {
                    await Progress.run(
                        vscode.l10n.t("Dumping {0}_{1}…", node.getHost(), node.schema),
                        async () => {
                            const process = spawn("mysqldump", args, { stdio: ["ignore", "pipe", "pipe"] });
                            child = process;
                            const output = fs.createWriteStream(folderPath.fsPath);
                            let stderr = "";
                            process.stderr?.on("data", (chunk) => { stderr = (stderr + String(chunk)).slice(-4000); });
                            process.stdout?.pipe(output);
                            const finished = new Promise<void>((resolve, reject) => {
                                process.on("error", reject);
                                process.on("close", (code) => {
                                    if (code === 0) {
                                        resolve();
                                    } else {
                                        reject(new Error(`mysqldump exited with code ${code}${stderr ? `: ${stderr.trim()}` : ""}`));
                                    }
                                });
                                output.on("error", reject);
                            });
                            try {
                                await finished;
                            } finally {
                                await new Promise<void>((resolve) => output.end(() => resolve()));
                            }
                        },
                        {
                            delayMs: 300,
                            cancellable: true,
                            // the child is a real process: stopping it stops the dump
                            onCancel: () => child?.kill("SIGTERM"),
                        },
                    );
                } catch (error) {
                    MysqlDumpService.removeFile(folderPath.fsPath);
                    Console.reportError(error, "Backup failed");
                    return;
                } finally {
                    MysqlDumpService.removeFile(defaultsFile);
                }
                vscode.window.showInformationMessage(vscode.l10n.t(`Backup {0}_{1} success!`, node.getHost(), node.schema),
                    'open').then(action => {
                    if (action == 'open') {
                        vscode.commands.executeCommand('vscode.open', vscode.Uri.file(folderPath.fsPath));
                    }
                });
            }
            return Promise.reject("Dump canceled.");
        }

        return super.dump(node, withData);
    }

}