import { FieldInfo } from "@/common/typeDef";

export interface ResultNew {
    sql: string;
    fields: FieldInfo[];
    rows: object[];
    /** Set for statements that change rows instead of returning them. */
    affectedRows?: number;
    lastInsertRowid?: number;
}
