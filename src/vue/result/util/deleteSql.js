// The DELETE statement for the rows a person selected in the grid.
//
// This lived inside the confirm dialog of the result page, next to `this.$confirm`, so the only way
// to look at it was to read the file. It decides what gets deleted, which makes it the most
// dangerous text the webview builds: a wrong WHERE clause removes rows nobody selected.
//
// Identifiers and literals are passed in (`wrap`, `quote`, `typeOf`) instead of imported, so the
// module has no dependencies and can be exercised on its own.

const ELASTIC = "ElasticSearch";
const MONGO = "MongoDB";

/** Why no statement could be built. The caller turns these into a message. */
export const DELETE_ERROR = {
    NO_ROWS: "no-rows",
    UNADDRESSABLE: "unaddressable",
};

/**
 * @returns {{sql: string} | {error: string}}
 *   `no-rows` - nothing is selected;
 *   `unaddressable` - the selected rows have no value in the key column, so no statement can name
 *   them. The old code emitted `=undefined` or an empty `$in:[]`, which deletes nothing (or, worse,
 *   looks like it worked).
 */
export function deleteStatementOf(input) {
    const rows = Array.isArray(input.rows) ? input.rows : [];
    if (!rows.length) {
        return { error: DELETE_ERROR.NO_ROWS };
    }

    const { dbType, table, primaryKey, wrap, quote, typeOf } = input;
    const keyList = Array.isArray(input.primaryKeyList) ? input.primaryKeyList : [];
    const composite = keyList.length > 1;
    const addressed = (row) => (composite
        ? keyList.every((key) => row[key.name] != null)
        : row[primaryKey] != null);
    const usable = rows.filter(addressed);

    if (dbType === ELASTIC) {
        return elasticDelete(table, primaryKey, usable);
    }
    if (!usable.length) {
        return { error: DELETE_ERROR.UNADDRESSABLE };
    }
    if (dbType === MONGO) {
        const values = usable.map((row) => quote(typeOf(primaryKey), row[primaryKey]));
        return { sql: `db('${input.database}').collection("${table}")\n              .deleteMany({_id:{$in:[${values.join(",")}]}})` };
    }
    return sqlDelete(table, primaryKey, keyList, composite, usable, wrap, quote, typeOf);
}

/** Elasticsearch addresses a document by _id: raw in the bulk body, a path segment otherwise. */
function elasticDelete(table, primaryKey, usable) {
    const ids = usable.map((row) => String(row[primaryKey]));
    if (!ids.length) {
        return { error: DELETE_ERROR.UNADDRESSABLE };
    }
    if (ids.length > 1) {
        // the bulk body has to end with a newline, and an id is not a SQL literal
        const lines = ids.map((id) => `{ "delete" : { "_index" : "${table}", "_id" : ${JSON.stringify(id)} } }`);
        return { sql: `POST /_bulk\n${lines.join("\n")}\n` };
    }
    return { sql: `DELETE /${table}/_doc/${encodeURIComponent(ids[0])}` };
}

function sqlDelete(table, primaryKey, keyList, composite, usable, wrap, quote, typeOf) {
    const quotedTable = wrap(table);
    if (composite) {
        // every key column has to be in the WHERE clause: primaryKey only holds the last one, so
        // deleting one row of order_item(order_id, product_id) by product_id removed that product
        // from every order
        const clauses = usable.map((row) => "(" + keyList
            .map((key) => `${wrap(key.name)}=${quote(key.simpleType || key.type, row[key.name])}`)
            .join(" AND ") + ")");
        return { sql: `DELETE FROM ${quotedTable} WHERE ${clauses.join(" OR ")}` };
    }
    const values = usable.map((row) => quote(typeOf(primaryKey), row[primaryKey]));
    const column = wrap(primaryKey);
    if (values.length > 1) {
        return { sql: `DELETE FROM ${quotedTable} WHERE ${column} in (${values.join(",")})` };
    }
    return { sql: `DELETE FROM ${quotedTable} WHERE ${column}=${values[0]}` };
}
