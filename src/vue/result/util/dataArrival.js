// What the grid does when a new result arrives.
//
// Two rules live here. A result that comes back from a condition filter must not throw the filter
// away - the person typed it, and the page re-reads the data with it applied. Any other result is a
// new statement, so the grid resets: columns, widths, sort, filter row.
//
// The rules were inside the message handler next to this.result and this.toolbar, so the only way to
// see them was to read the file. They are plain data in and plain data out now.

/**
 * @param {{sameTable?: boolean, applyingConditionFilter?: boolean, baseTableSql?: string, conditionFilters?: object[], sql?: string}} input
 * @returns {{mode: "clear"|"reset", baseTableSql: string, conditionFilters: object[], conditionFilterApplying: boolean}}
 *   `clear` keeps the grid's structure (the columns and widths of the same table), `reset` rebuilds
 *   it for a new statement.
 */
export function dataArrivalPlan(input) {
    const applying = Boolean(input.applyingConditionFilter);
    const previousBaseSql = input.baseTableSql || "";
    const previousFilters = (input.conditionFilters || []).map((row) => ({ ...row }));
    if (input.sameTable || applying) {
        return {
            mode: "clear",
            // the base statement is what the filter was applied to: the new answer carries the
            // filtered SQL, so losing the base would make the next filter stack on itself
            baseTableSql: applying ? (previousBaseSql || input.sql || "") : previousBaseSql,
            conditionFilters: applying ? previousFilters : (input.conditionFilters || []),
            conditionFilterApplying: false,
        };
    }
    return {
        mode: "reset",
        baseTableSql: previousBaseSql,
        conditionFilters: input.conditionFilters || [],
        conditionFilterApplying: false,
    };
}
