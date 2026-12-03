import { FieldInfo } from "@/common/typeDef";
import { Node } from "@/model/interface/node";

/** Driver rows: objects keyed by column name, or plain values for some backends. */
export type ExportRows = Array<Record<string, unknown>>;

export class ExportContext {
    dbOption!: Node;
    type!: ExportType;
    withOutLimit!: boolean;
    table!: string;
    sql!: string;
    /**
     * es only
     */
    request?: unknown;
    exportPath!: string;
    /**
     * internal: fields 
     */
    fields!: FieldInfo[];
    /**
     * internal: result
     */
    rows!: ExportRows;
}

export enum ExportType {
    excel = "xlsx", sql = "sql", csv = "csv",json = "json"
}
