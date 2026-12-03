import { MessageType } from "@/common/constants";

/**
 * The line the result page shows for an answer that has no grid: a DML/DDL write, a generic success
 * block, or a failure.
 *
 * The DML line is also what tells the grid to reload: the page looks for "Affected N Rows" in it, so
 * a write that affected zero rows has to produce the same shape as any other, or the grid keeps
 * showing rows that are no longer there.
 */
export interface MessageTextSource {
    affectedRows?: number;
    message?: string;
}

export function resultMessageText(type: MessageType | string, res: MessageTextSource | undefined): string | undefined {
    switch (type) {
        case MessageType.MESSAGE_BLOCK:
            return "EXECUTE SUCCESS !";
        case MessageType.DML:
        case MessageType.DDL:
            return `EXECUTE SUCCESS: Affected ${res?.affectedRows} Rows.`;
        case MessageType.ERROR:
            return `EXECUTE FAIL: &nbsp;&nbsp;${res?.message}.`;
        default:
            return undefined;
    }
}
