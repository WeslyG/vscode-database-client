// A Mongo document can carry two hundred fields, and the grid drew a column for every one of
// them: the first screen was a wall of headers, the table was slow, and the column picker was a
// list of two hundred checkboxes. The grid now opens with a readable number of columns, says how
// many are hidden, and offers one button to show the rest.
export const INITIAL_COLUMN_LIMIT = 30;

/** The field names, lowercased: the picker and the selection are compared case-insensitively. */
export function columnNames(fields) {
    return (Array.isArray(fields) ? fields : [])
        .map((field) => (field && field.name ? String(field.name) : ""))
        .filter((name) => name.length > 0)
        .map((name) => name.toLowerCase());
}

/** What the grid shows before the person touches the picker. */
export function initialColumns(fields, limit = INITIAL_COLUMN_LIMIT) {
    const names = columnNames(fields);
    if (limit > 0 && names.length > limit) {
        return names.slice(0, limit);
    }
    return names;
}

/** The fields whose column is shown, in the order the statement returned them. */
export function selectVisibleFields(fields, showColumns) {
    const shown = new Set((Array.isArray(showColumns) ? showColumns : []).map((name) => String(name).toLowerCase()));
    return (Array.isArray(fields) ? fields : []).filter((field) => field && field.name && shown.has(String(field.name).toLowerCase()));
}

/** How many fields exist that the person cannot see right now. */
export function hiddenColumnCount(fields, showColumns) {
    return columnNames(fields).length - selectVisibleFields(fields, showColumns).length;
}

/**
 * The table metadata (type, comment, nullable) of one field.
 *
 * The header used to take the field's position in the filtered list and read columnList[index]:
 * as soon as one column was hidden, the type shown next to a column belonged to another column.
 */
export function columnMeta(columnList, name) {
    if (!name || !Array.isArray(columnList)) {
        return undefined;
    }
    const wanted = String(name).toLowerCase();
    return columnList.find((column) => column && column.name && String(column.name).toLowerCase() === wanted);
}

export default {
    INITIAL_COLUMN_LIMIT,
    columnNames,
    initialColumns,
    selectVisibleFields,
    hiddenColumnCount,
    columnMeta,
};
