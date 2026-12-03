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
    sql: string;
}

/** Payload of the "next" message: the SQL to page plus the target page. */
export interface NextPageMessage extends SqlMessage {
    pageNum: number;
    pageSize: number;
}

/** Payload of the "export" message: the export options chosen in the webview. */
export interface ExportMessage {
    option: ExportContext;
}

/** Payload of "saveModify": either the structured form or a bare SQL string. */
export interface SaveModifyMessage {
    statements?: Array<{ sql: string; values?: unknown[] }>;
}

/** The message the workspace page re-emits to its own webview after a query. */
export interface QueryWorkspaceMessage {
    type: string;
    content: object;
}
