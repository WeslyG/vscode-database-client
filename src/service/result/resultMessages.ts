import { randomUUID } from "crypto";
import { DatabaseType, MessageType } from "@/common/constants";
import { ExportContext } from "@/service/export/exportContext";

/**
 * The payloads the result webview sends back.
 *
 * They were declared twice, once in query.ts and once in queryWorkspace.ts, and the two copies were
 * identical - which is how a message contract drifts: one page gains a field and the other does not
 * notice.
 */

/** Payload of the "execute" and "count" messages. */
export interface SqlMessage {
    resultId?: string;
    sql: string;
}

/** Payload of the "next" message: the SQL to page plus the target page. */
export interface NextPageMessage extends SqlMessage {
    pageNum: number;
    pageSize: number;
}

/** Payload of the "export" message: the export options chosen in the webview. */
export interface ExportMessage {
    resultId: string;
    option: ExportContext;
}

/** A batch can only be applied to the result the user edited. */
export interface SaveModifyMessage {
    resultId: string;
    statements?: Array<{ sql: string; values?: unknown[] }>;
}

/** The message the workspace page re-emits to its own webview after a query. */
export interface QueryWorkspaceMessage {
    type: string;
    content: object;
}

/** Keep row actions tied to the most recent DATA or page. RUN, errors
 * and immutable RETURNING snapshots must never allow an automatic replay. */
export class ResultBinding {
    private static readonly active = new WeakMap<object, ResultBinding>();
    private readonly sql?: string;
    public id?: string;

    constructor(private panel: object, type?: string, content?: object) {
        ResultBinding.active.set(panel, this);
        const data = content as { sql?: string; snapshot?: boolean } | undefined;
        if (type === MessageType.DATA && !data?.snapshot) {
            this.sql = data?.sql;
            this.id = randomUUID();
        }
    }

    public matches(id?: string, sql?: string): boolean {
        return !!this.id && this.id === id && (sql === undefined || sql === this.sql) &&
            ResultBinding.active.get(this.panel) === this;
    }

    public nextPage(): string {
        return this.id = randomUUID();
    }
}

// VS Code serializes postMessage payloads as JSON. DuckDB also returns bigint
// inside lists and structs, and for the Count column of ordinary writes.
function duckDbViewValue(value: unknown): unknown {
    if (typeof value === "bigint") return String(value);
    if (Array.isArray(value)) return value.map(duckDbViewValue);
    if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
        return Object.fromEntries(Object.entries(value).map(([key, cell]) => [key, duckDbViewValue(cell)]));
    }
    return value;
}

export function viewRows(dbType: DatabaseType | undefined, rows: unknown[]): unknown[] {
    return dbType === DatabaseType.DUCKDB ? rows.map(duckDbViewValue) : rows;
}
