/**
 * Whether the answer to a statement is a write that reported how many rows it touched.
 *
 * The check used to be `if (affectedRows)`, which is false for a statement that matched nothing:
 * an UPDATE or DELETE whose WHERE clause found no rows answers with 0, the page fell through to the
 * generic "message block", and the person saw no message at all and a grid that did not reload -
 * exactly the case where a typo in the WHERE clause should be visible.
 */
export interface AffectedAnswer {
    affectedRows?: number;
}

/**
 * @returns the row count, including zero, or undefined when the answer is not a write answer.
 */
export function affectedRowsOf(data: unknown): number | undefined {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
        return undefined;
    }
    const value = (data as AffectedAnswer).affectedRows;
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
