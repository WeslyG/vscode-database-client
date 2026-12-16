import * as fs from "fs";
import { randomUUID } from "crypto";
import * as path from "path";
import { window } from "vscode";
import { Console } from "@/common/Console";
import { Progress } from "@/common/progress";
import { QueryRunner } from "../connect/queryRunner";
import { Node } from "../../model/interface/node";
import { DelimiterHolder } from "../common/delimiterHolder";
import { ConnectionManager } from "../connectionManager";
import * as vscode from 'vscode';

export abstract class ImportService {

    /**
     * Runs a .sql file as one batch.
     *
     * It used to run under the old progress helper: no way to stop a script that turned out to
     * be wrong, and a failure only surfaced as a rejection. The import runs on its own session,
     * so stopping it is honest - the session is dropped and nothing else is touched.
     */
    public async importSql(importPath: string, node: Node): Promise<void> {
        const importSessionId = `import_${randomUUID()}`;
        let cancelled = false;
        try {
            // a big file must not block the extension host while it is read
            const source = await fs.promises.readFile(importPath, 'utf8');
            const parseResult = DelimiterHolder.parseBatch(source, node.getConnectId());
            await Progress.run(
                vscode.l10n.t("Importing {0}", path.basename(importPath)),
                async (report) => {
                    report.report(vscode.l10n.t("Running the script…"));
                    await node.execute(parseResult.sql, importSessionId);
                },
                {
                    delayMs: 400,
                    cancellable: true,
                    onCancel: () => {
                        cancelled = true;
                        QueryRunner.cancel(importSessionId);
                        ConnectionManager.removeConnection(importSessionId);
                    },
                },
            );
        } catch (error) {
            if (cancelled) {
                window.showInformationMessage(vscode.l10n.t("Import cancelled; the script was stopped."));
                Console.info(`import ${importPath} cancelled by the user`);
            } else {
                Console.reportError(error, "Import failed");
            }
            return;
        } finally {
            ConnectionManager.removeConnection(importSessionId);
        }
        window.showInformationMessage(`Import sql file ${importPath} success!`);
    }

    public filter():any {
        return { Sql: ['sql'] };
    }

}
