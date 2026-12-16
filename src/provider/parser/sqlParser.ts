import { DelimiterHolder } from "@/service/common/delimiterHolder";
import { ConnectionManager } from "@/service/connectionManager";
import * as vscode from "vscode";
import { SQLBlock } from "./sqlBlcok";
import { TokenContext } from "./tokenContext";

export class SQLParser {
    public static parseBlockSingle(document: vscode.TextDocument, current?: vscode.Position): SQLBlock {
        return this.parseBlocks(document, current)[0];
    }

    public static parseBlocks(document: vscode.TextDocument, current?: vscode.Position): SQLBlock[] {
        const source = document.getText();
        const { statements } = DelimiterHolder.parse(source, ConnectionManager.tryGetConnection());
        const cursor = current ? document.offsetAt(current) : undefined;
        const blocks: SQLBlock[] = [];
        for (const statement of statements) {
            if (cursor !== undefined && statement.end < cursor) continue;
            const { start, end, code, sql, comments } = statement;
            const range = new vscode.Range(document.positionAt(code), document.positionAt(end));
            const context = new TokenContext();
            let { line, character } = document.positionAt(start);
            let comment = 0;
            // Keep the source untouched for execution. Completion tokens can
            // ignore comments without deleting text or shifting their positions.
            for (let index = start; index < start + sql.length; index++) {
                if (comments[comment]?.end === index) comment++;
                const ch = source[index];
                if (comments[comment]?.start <= index) context.endToken(line, character);
                else context.appendChar(line, character, ch);
                if (ch === "\n") {
                    line++;
                    character = 0;
                } else character++;
            }
            context.endToken(line, character);
            blocks.push({ sql, range, tokens: context.tokens, scopes: context.scopes });
            if (current) break;
        }
        return blocks;
    }
}
