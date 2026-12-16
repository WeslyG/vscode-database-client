import { ColumnMeta, FieldInfo } from "@/common/typeDef";

/**
 * Fields every result payload may carry once it reaches the result view.
 */
export class QueryResponse {
    /** id of the query transaction, set when the panel is opened */
    public transId?: string;
    public viewId?: string;
    /**
     * es only: the parsed request, re-sent when the result view pages or exports
     */
    public request?: unknown;
}

export class RunResponse extends QueryResponse {
    public sql!: string;
}

export class MessageResponse extends QueryResponse {
    public message!: string;
    public success!: boolean;
}

export class DataResponse extends QueryResponse {
    public sql!: string;
    public costTime!: number;
    /** undefined when the query does not map to a single table */
    public primaryKey?: string;
    public columnList!: Array<ColumnMeta | FieldInfo>;
    public primaryKeyList!: ColumnMeta[];
    public database?: string;
    public table!: string | null;
    public data!: unknown[];
    public fields!: FieldInfo[];
    public pageSize!: number;
    public tableCount!: number;
    public total?: number;
    public snapshot?: boolean;
}

export class ErrorResponse extends QueryResponse {
    public sql!: string;
    public costTime!: number;
    public message!: string;
}

export class DMLResponse extends QueryResponse {
    public sql!: string;
    public costTime!: number;
    public message?: string;
    public affectedRows!: number;
    public isInsert!: boolean;
}

export type QueryResult = RunResponse | MessageResponse | DataResponse | ErrorResponse | DMLResponse;
