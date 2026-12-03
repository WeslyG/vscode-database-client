import * as vscode from "vscode";
import { AbstractPageService } from "./pageService";

export class CassandraPageService extends AbstractPageService {
    public build(sql: string, page: number, pageSize: number): string {
        if (page > 1 && typeof vscode.window.showWarningMessage === "function") {
            vscode.window.showWarningMessage(
                vscode.l10n.t("Cassandra does not support OFFSET. Showing the first {0} rows.", pageSize)
            );
        }
        return super.build(sql, page, pageSize);
    }

    protected buildPageSql(sql: string, _start: number, limit: number): string {
        // CQL has LIMIT but no OFFSET, so every page is served from the start.
        const base = sql.replace(/;\s*$/, "");
        if (/\blimit\b/i.test(base)) {
            return base.replace(/\blimit\b.+/ig, `LIMIT ${limit}`);
        }
        return `${base} LIMIT ${limit}`;
    }
}
