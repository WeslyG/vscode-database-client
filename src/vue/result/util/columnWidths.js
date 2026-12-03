// How wide a grid column opens.
//
// The result page computed this while drawing the header, cached the answer on the table instance
// and recursed over the first eleven rows. Nothing was wrong with the arithmetic, but it could not
// be looked at without mounting the page, and the cache hid which inputs produced which width.

/** Rows a width may look at: the first eleven, as the recursive version did. */
export const WIDTH_SAMPLE_ROWS = 11;
export const MIN_WIDTH = 70;
export const MAX_WIDTH = 150;

/**
 * The width of one column: the widest of its name, its type and the values in the sample rows,
 * ten pixels per character, kept between 70 and 150.
 */
export function columnWidthOf(field, rows = []) {
    if (!field || !field.name) {
        return MIN_WIDTH;
    }
    const sample = (Array.isArray(rows) ? rows : []).slice(0, WIDTH_SAMPLE_ROWS);
    let widest = Math.max(String(field.name).length * 10, String(field.type).length * 10);
    for (const row of sample) {
        if (row == null || row[field.name] === undefined) {
            // a Mongo document does not have to carry every field: measuring a missing one as the
            // word "undefined" made its column 90 pixels wide for no reason
            continue;
        }
        widest = Math.max(widest, String(row[field.name]).length * 10);
    }
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, widest));
}

/** Widths for a whole header, keyed by field name. */
export function columnWidthsOf(fields, rows = []) {
    const widths = {};
    for (const field of Array.isArray(fields) ? fields : []) {
        if (!field || !field.name) {
            continue;
        }
        widths[field.name] = columnWidthOf(field, rows);
    }
    return widths;
}
