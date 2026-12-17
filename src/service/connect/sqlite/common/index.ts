import { FieldInfo } from "@/common/typeDef";

export interface ResultNew {
    sql: string;
    sessionLocal?: boolean;
    fields: FieldInfo[];
    rows: Record<string, unknown>[];
    /** Set for statements that change rows instead of returning them. */
    affectedRows?: number;
    lastInsertRowid?: number;
}
