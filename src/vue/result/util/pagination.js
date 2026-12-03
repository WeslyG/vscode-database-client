// What the result page does with a paging message: which page to ask for next, and how many rows
// the grid claims to hold.
//
// Both were decided inside the message handler, mixed with the component's state, and both have an
// edge that is easy to get wrong: a page number below zero is a request the server cannot answer,
// and a result that is not a plain table carries a synthetic filter row that must not be counted as
// data.

/** A grid with no table behind it (Mongo, Elasticsearch, a join) carries a filter row at the top. */
export const FILTER_ROW = { isFilter: true, content: "" };

/** The first page is 0 in this codebase. */
export const FIRST_PAGE = 0;

/**
 * The page the "next"/"previous"/"jump" request should ask for.
 *
 * @param {{current: number, delta: number, pageSize: number, jump?: boolean}} input
 *   `delta` is a step for next/previous and an absolute page when `jump` is true.
 * @returns {{pageNum: number, pageSize: number}}
 */
export function nextPageOf(input) {
    const current = Number(input.current) || 0;
    const delta = Number(input.delta) || 0;
    const pageSize = Number(input.pageSize) || 0;
    const pageNum = input.jump ? delta : current + delta;
    return {
        // a negative page is not a page: clicking "previous" on the first page used to ask the
        // server for page -1
        pageNum: Math.max(FIRST_PAGE, pageNum),
        pageSize,
    };
}

/**
 * How many rows the grid says it has.
 *
 * @returns {{total: number} | {needsCount: true}}
 *   `needsCount` when the answer cannot be known from the page alone and the server has to be
 *   asked (a full page of a single table).
 */
export function resolveTotal(input) {
    const provided = input.total;
    if (provided != null && provided !== "") {
        const parsed = parseInt(provided, 10);
        return { total: Number.isFinite(parsed) ? parsed : 0 };
    }
    const rows = Array.isArray(input.rows) ? input.rows.length : (Number(input.rowCount) || 0);
    const pageSize = Number(input.pageSize) || 0;
    if (input.tableCount === 1 && pageSize < rows + 1) {
        return { needsCount: true };
    }
    // the synthetic filter row is not a result row
    return { total: Math.max(0, rows - (input.isTableResult ? 0 : 1)) };
}

/** The rows of a page, with the filter row the grid expects in front of them. */
export function pageRowsOf(rows, isTableResult) {
    const data = Array.isArray(rows) ? rows.slice() : [];
    if (!isTableResult) {
        data.unshift({ ...FILTER_ROW });
    }
    return data;
}

/**
 * Whether a DML answer means the grid has to re-read its data: the statement wrote rows, or it was
 * an insert, after which the page the user is looking at is stale.
 */
export function refreshAfterWrite(response) {
    if (!response) {
        return false;
    }
    const message = typeof response.message === "string" ? response.message : "";
    // the DML answer is "EXECUTE SUCCESS: Affected 3 Rows." - the old test looked for the word
    // "AffectedRows", which nothing ever sends, so an UPDATE or a DELETE left the grid showing the
    // values it had before the write
    return /affected\s+\d+\s+rows/i.test(message) || Boolean(response.isInsert);
}
