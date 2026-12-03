// The affected-row count of a DML statement, checked on a live server.
//
// This is how the query page decides to say "Affected N Rows" instead of opening a result grid, so
// a connector that reports the wrong number (or none) changes what the user sees. It was zero for
// SQL Server until the count was taken from the driver's callback.
const rows = (count) => `expected ${count} affected rows`;
const affected = (count) => (data) => (data && Number(data.affectedRows) === count ? `affectedRows=${count}` : false);

/** Steps that insert, update and delete rows in an existing scratch table and check the counts. */
const affectedRowsSteps = (table) => [
    { name: "dml: insert affected rows", sql: `insert into ${table} values (10,'x',1),(11,'y',2)`, check: affected(2) },
    { name: "dml: update affected rows", sql: `update ${table} set amount = 3 where id >= 10`, check: affected(2) },
    { name: "dml: delete affected rows", sql: `delete from ${table} where id >= 10`, check: affected(2) },
    { name: "dml: no rows matched", sql: `update ${table} set amount = 4 where id = 99999`, check: affected(0) },
];

module.exports = { affectedRowsSteps, rows };
