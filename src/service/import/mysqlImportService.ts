import { Node } from "../../model/interface/node";
import { spawn, ChildProcess } from "child_process";
import * as fs from "fs";
import { Console } from "../../common/Console";
import { Progress } from "@/common/progress";
import { TempFiles } from "@/common/tempFiles";
import { NodeUtil } from "../../model/nodeUtil";
import { ImportService } from "./importService";
import * as path from "path";
import * as vscode from "vscode";
var commandExistsSync = require('command-exists').sync;

export class MysqlImportService extends ImportService {

    public async importSql(importPath: string, node: Node): Promise<void> {

        if (commandExistsSync('mysql')) {
            NodeUtil.of(node)
            const host = node.usingSSH ? "127.0.0.1" : node.host
            const port = node.usingSSH ? NodeUtil.getTunnelPort(node.getConnectId()) : node.port;
            // The password used to be an argument (-p<pw>) and the file name went through a
            // shell. Both are gone: an option file readable only by this user, and execFile
            // with an argument list, so nothing is re-parsed.
            const defaultsFile = TempFiles.write("import", [
                "[client]",
                `host=${TempFiles.optionValue(host)}`,
                `port=${TempFiles.optionValue(port)}`,
                `user=${TempFiles.optionValue(node.user)}`,
                `password=${TempFiles.optionValue(node.password)}`,
                "",
            ].join("\n"));
            let child: ChildProcess | undefined;
            try {
                await Progress.run(
                    vscode.l10n.t("Importing {0}", path.basename(importPath)),
                    async () => {
                        const args = [`--defaults-extra-file=${defaultsFile}`];
                        if (node.schema) {
                            args.push(String(node.schema));
                        }
                        const process = spawn("mysql", args, { stdio: ["pipe", "pipe", "pipe"] });
                        child = process;
                        let stderr = "";
                        process.stderr?.on("data", (chunk) => { stderr = (stderr + String(chunk)).slice(-4000); });
                        const input = fs.createReadStream(importPath);
                        input.pipe(process.stdin!);
                        input.on("error", (error) => process.kill("SIGTERM"));
                        await new Promise<void>((resolve, reject) => {
                            process.on("error", reject);
                            process.on("close", (code) => {
                                if (code === 0) {
                                    resolve();
                                } else {
                                    reject(new Error(`mysql exited with code ${code}${stderr ? `: ${stderr.trim()}` : ""}`));
                                }
                            });
                        });
                    },
                    {
                        delayMs: 400,
                        cancellable: true,
                        onCancel: () => child?.kill("SIGTERM"),
                    },
                );
                vscode.window.showInformationMessage(`Import sql file ${importPath} success!`);
            } catch (error) {
                Console.reportError(error, "Import failed");
            } finally {
                TempFiles.remove(defaultsFile);
            }
            return;
        }
        return super.importSql(importPath, node);
    }

}