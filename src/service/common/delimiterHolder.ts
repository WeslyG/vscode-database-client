import { parseScript } from "@/common/sqlStatements";
import type { Node } from "@/model/interface/node";
import { ProfileLifecycle } from "../profileLifecycle";
import { sessionKey } from "../sessionKey";

export class DelimiterHolder {
    private static readonly separators = new Map<string, string>();

    /** Editor previews must not change the delimiter of a later run. */
    public static parse(sql: string, node?: Node | null, execute = false, cursor?: number) {
        const key = node?.dbType === "MySQL" ? sessionKey(node) + "#" + ProfileLifecycle.generation(node) : undefined;
        const script = parseScript(sql, node?.dbType, key ? this.separators.get(key) : undefined);
        if (cursor !== undefined) {
            // Only the command under the cursor takes effect. Keep the original
            // lexical boundaries, including separators set earlier in this file.
            const directive = script.directives.find(item => item.start <= cursor && cursor <= item.end);
            const statement = script.statements.find(item => item.end >= cursor);
            script.statements = !directive && statement ? [statement] : [];
            script.directives = directive ? [directive] : [];
            if (directive) script.delimiter = directive.delimiter;
        }
        if (execute && key && script.directives.length) {
            if (script.delimiter === ";") this.separators.delete(key);
            else this.separators.set(key, script.delimiter);
        }
        return script;
    }

    /** File imports run on a private session with the default separator. */
    public static parseBatch(sql: string, databaseType?: string): string {
        if (databaseType !== "MySQL") return sql;
        const script = parseScript(sql, databaseType);
        if (!script.directives.length) return sql;
        // Keep the separator outside trailing line comments.
        return script.statements.map(statement => statement.sql).join("\n;\n");
    }
}
