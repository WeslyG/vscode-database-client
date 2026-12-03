import { Console } from "@/common/Console";
import { Progress } from "@/common/progress";
import { TempFiles } from "@/common/tempFiles";
import { Node } from "@/model/interface/node";
import { NodeUtil } from "@/model/nodeUtil";
import { spawn, ChildProcess } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { ImportService } from "./importService";
var commandExistsSync = require('command-exists').sync;

export class PostgresqlImportService extends ImportService {
    public async importSql(importPath: string, node: Node): Promise<void> {

        if (commandExistsSync('psql')) {
            NodeUtil.of(node)
            const host = node.usingSSH ? "127.0.0.1" : node.host
            const port = node.usingSSH ? NodeUtil.getTunnelPort(node.getConnectId()) : node.port;
            // PGPASSWORD used to be exported inside a shell string, so it was visible in ps
            // and went through a shell. psql has a proper mechanism: a password file, pointed
            // at by PGPASSFILE, readable only by this user.
            const passwordFile = TempFiles.write("pgpass",
                `${host}:${port}:*:${node.user}:${String(node.password ?? "").replace(/\\/g, "\\\\").replace(/:/g, "\\:")}\n`);
            let child: ChildProcess | undefined;
            try {
                await Progress.run(
                    vscode.l10n.t("Importing {0}", path.basename(importPath)),
                    async () => {
                        const args = ["-h", String(host), "-p", String(port), "-U", String(node.user)];
                        if (node.database) {
                            args.push("-d", String(node.database));
                        }
                        const process = spawn("psql", args, {
                            stdio: ["pipe", "pipe", "pipe"],
                            env: { ...process_env(), PGPASSFILE: passwordFile },
                        });
                        child = process;
                        let stderr = "";
                        process.stderr?.on("data", (chunk) => { stderr = (stderr + String(chunk)).slice(-4000); });
                        const input = fs.createReadStream(importPath);
                        input.pipe(process.stdin!);
                        input.on("error", () => process.kill("SIGTERM"));
                        await new Promise<void>((resolve, reject) => {
                            process.on("error", reject);
                            process.on("close", (code) => {
                                if (code === 0) {
                                    resolve();
                                } else {
                                    reject(new Error(`psql exited with code ${code}${stderr ? `: ${stderr.trim()}` : ""}`));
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
                TempFiles.remove(passwordFile);
            }
            return;
        }
        return super.importSql(importPath, node);
    }
}
/** process.env as a plain record: the spawn options want one, and the name is shadowed here. */
function process_env(): Record<string, string | undefined> {
    return { ...process.env };
}
