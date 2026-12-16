import { parseScript } from "@/common/sqlStatements";
import type { Node } from "@/model/interface/node";
import { ProfileLifecycle } from "../profileLifecycle";
import { sessionKey } from "../sessionKey";

export class DelimiterHolder {
    private static readonly separators = new Map<string, string>();

    /** Editor previews must not change the delimiter of a later run. */
    public static parse(sql: string, node?: Node | null, cursor?: number) {
        const key = node?.dbType === "MySQL" ? sessionKey(node) + "#" + ProfileLifecycle.generation(node) : undefined;
        const script = parseScript(sql, node?.dbType, key ? this.separators.get(key) : undefined);
        if (cursor !== undefined) {
            // Only the command under the cursor takes effect. Keep the original
            // lexical boundaries, including separators set earlier in this file.
            const statement = script.statements.find(item => item.end >= cursor);
            // Whitespace and comments before a directive must not cause the
            // editor to skip it and execute a later statement instead.
            const directive = script.directives.find(item => item.end >= cursor && (!statement || item.start < statement.start));
            script.statements = !directive && statement ? [statement] : [];
            script.directives = directive ? [directive] : [];
        }
        // Scanning needs all separators up front. Only directives reached by
        // execution may affect subsequent runs on this target.
        let next = 0;
        const applyThrough = (offset: number) => {
            if (!key) return;
            while (script.directives[next]?.end <= offset) {
                const { delimiter } = script.directives[next++];
                if (delimiter === ";") this.separators.delete(key);
                else this.separators.set(key, delimiter);
            }
        };
        return { ...script, applyThrough };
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
