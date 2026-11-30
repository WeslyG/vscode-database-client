/**
 * A result cell is data, not markup.
 *
 * Elasticsearch answers a search with `<em>` around the matched words when the query asked
 * for highlights, and the grid used to inject every cell as HTML to show them. That made the
 * data itself markup: a document holding `<b>` rendered bold, and one holding a script tag
 * ran it inside the panel. Highlight tags are the only markup worth keeping, so everything
 * is escaped first and that one tag is put back.
 */
const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const HIGHLIGHT_TAG = /&lt;(\/?)em&gt;/g;
/** Anything tag-shaped that is not a bare highlight tag: the value has its own markup. */
const OTHER_TAG = /&lt;(?!\/?em&gt;)/;

export function markupSafe(value) {
    if (value === null || value === undefined) {
        return "";
    }
    const escaped = String(value).replace(/[&<>"']/g, (character) => ESCAPES[character]);
    // a value that carries its own tags keeps none of them, highlights included: restoring a
    // closing tag next to an escaped opening one is how malformed markup gets through
    return OTHER_TAG.test(escaped) ? escaped : escaped.replace(HIGHLIGHT_TAG, "<$1em>");
}

/** What a cell says when the pointer rests on it: the whole value, however long. */
export function cellTitle(value) {
    if (value === null || value === undefined) {
        return "";
    }
    const text = String(value);
    // a native tooltip is one line, and a megabyte of it would freeze the window
    return text.length > 4000 ? `${text.slice(0, 4000)}…` : text;
}
