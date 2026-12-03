// Drives the extension's own connection classes and dialects against live servers.
//
// The suites in suites.js say what to run; this says how. It runs the SQL the extension
// itself would send, through the same connection module the extension loads, so a driver
// upgrade or a dialect change shows up here before it shows up in the editor.
//
//   node test/live/run.js                 everything that is up
//   node test/live/run.js --only pg17     one suite, or a comma separated list
//   node test/live/run.js --list          what there is
//
// A suite whose server is not reachable is skipped, not failed: the point of running one
// suite is not to require the other twenty. Use --strict to turn skips into failures.
const path = require("path");
const { requireTs } = require("../testSetup");
const suites = require("./suites");

const root = path.join(__dirname, "..", "..");
require("fs").mkdirSync(path.join(__dirname, ".tmp"), { recursive: true });

// A connection module pulls tree nodes in, and those import each other; a stub keeps the
// cycle from running into a half-initialised module outside the bundle.
for (const stub of ["src/model/es/model/esIndexGroupNode.ts"]) {
    const file = path.join(root, stub);
    require.cache[file] = {
        id: file,
        filename: file,
        loaded: true,
        exports: { EsIndexGroup: class { async getChildren() { return []; } } },
    };
}

const args = process.argv.slice(2);
const only = args.includes("--only") ? (args[args.indexOf("--only") + 1] || "").split(",").filter(Boolean) : [];
const strict = args.includes("--strict");

if (args.includes("--list")) {
    for (const [key, spec] of Object.entries(suites)) {
        console.log(`${key.padEnd(14)} ${spec.name}`);
    }
    process.exit(0);
}

const selected = only.length ? only : Object.keys(suites);
for (const key of selected) {
    if (!suites[key]) {
        console.error(`unknown suite: ${key}`);
        process.exit(2);
    }
}

const runQuery = (connection, sql, values) => new Promise((resolve) => {
    if (!sql) {
        resolve({ ok: false, error: "no statement for this database" });
        return;
    }
    const started = Date.now();
    let settled = false;
    const timer = setTimeout(() => {
        if (!settled) {
            settled = true;
            resolve({ ok: false, error: "timeout", ms: Date.now() - started });
        }
    }, 30000);
    try {
        // a step may carry bind values, as the Cassandra driver needs for a prepared statement
        const done = (error, data) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            resolve({ ok: !error, error: error ? String(error.message || error).split("\n")[0] : "", data, ms: Date.now() - started });
        };
        if (values && values.length) {
            connection.query(sql, values, done);
        } else {
            connection.query(sql, done);
        }
    } catch (error) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, error: String(error.message || error).split("\n")[0] });
    }
});

const connectTo = (connection) => new Promise((resolve) => {
    const timer = setTimeout(() => resolve(new Error("connect timeout")), 30000);
    try {
        connection.connect((error) => {
            clearTimeout(timer);
            resolve(error || null);
        });
    } catch (error) {
        clearTimeout(timer);
        resolve(error);
    }
});

/** JSON, but a count of a big table is a BigInt and JSON.stringify throws on it. */
const describe = (value) => {
    try {
        return JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? item.toString() : item));
    } catch (_) {
        return String(value);
    }
};

const unreachable = (error) => /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|connect timeout|getaddrinfo|Could not connect|Connection refused|Server selection timed out|did not reply|OperationTimedOut|Connection terminated unexpectedly|server closed the connection|terminating connection/i.test(String(error && (error.message || error)));

/** A suite may declare `readySeconds` for a server that boots slowly (Cassandra needs a minute). */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runSuite(key) {
    const spec = suites[key];
    const connectionModule = requireTs(spec.module);
    const Connection = connectionModule[spec.export];
    if (!Connection) {
        return { key, name: spec.name, status: "failed", detail: `${spec.module} does not export ${spec.export}`, steps: [] };
    }

    const node = { ...spec.node, dbType: spec.dbType };
    // a server that is still booting is not a defect in the connector: retry until the suite's
    // readySeconds run out, and only then report it as unreachable
    let connection = new Connection(node);
    let error = await connectTo(connection);
    const deadline = Date.now() + (spec.readySeconds || 0) * 1000;
    while (error && unreachable(error) && Date.now() < deadline) {
        await sleep(3000);
        connection = new Connection(node);
        error = await connectTo(connection);
    }
    if (error) {
        const detail = String(error.message || error).split("\n")[0];
        return { key, name: spec.name, status: unreachable(error) ? "skipped" : "failed", detail, steps: [] };
    }

    // a suite with no query language drives its own client, so it gets the connection
    const context = { ...spec, node, connection, dialect: null };
    if (spec.dialectModule) {
        const dialectModule = requireTs(spec.dialectModule);
        const Dialect = dialectModule[spec.dialectExport];
        context.dialect = Dialect ? new Dialect() : null;
    }

    const steps = [];
    // a suite may compute its statements from the dialect, so `steps` is either an array
    // or a function of the suite context
    const declared = typeof spec.steps === "function" ? spec.steps(context) : (spec.steps || []);
    const stepsSpec = declared.concat(spec.cleanup ? spec.cleanup(context) : []);
    for (const step of stepsSpec) {
        if (step.sql === undefined && step.run) {
            const started = Date.now();
            try {
                const detail = await step.run(context);
                steps.push({ name: step.name, ok: true, detail: String(detail === undefined ? "" : detail).slice(0, 120), ms: Date.now() - started });
            } catch (stepError) {
                steps.push({ name: step.name, ok: false, detail: String(stepError.message || stepError).slice(0, 120), ms: Date.now() - started });
            }
            continue;
        }
        const result = await runQuery(connection, step.sql, step.values);
        let ok = result.ok;
        let detail = result.ok ? `${result.data === undefined ? "ok" : describe(result.data).slice(0, 100)}` : result.error;

        // `expect` is what the step is about: a statement that must fail is as much a test
        // as one that must return rows
        if (step.expect === "error") {
            ok = !result.ok;
            detail = result.ok ? "expected an error, the statement succeeded" : result.error;
        } else if (ok && step.expect === "rows") {
            const rows = Array.isArray(result.data) ? result.data : [];
            const minimum = step.min === undefined ? 1 : step.min;
            if (rows.length < minimum) {
                ok = false;
                detail = minimum === 1 ? "expected rows, got none" : `expected at least ${minimum} rows, got ${rows.length}`;
            }
        } else if (ok && step.expect === "number") {
            const value = Array.isArray(result.data) ? result.data.length : result.data;
            if (typeof value !== "number" && typeof value !== "bigint") {
                ok = false;
                detail = `expected a number, got ${describe(result.data).slice(0, 60)}`;
            }
        }
        if (ok && step.check) {
            try {
                const verdict = step.check(result.data);
                if (verdict === false) {
                    ok = false;
                    detail = "check returned false";
                } else if (typeof verdict === "string") {
                    detail = verdict;
                }
            } catch (checkError) {
                ok = false;
                detail = String(checkError.message || checkError);
            }
        }
        steps.push({ name: step.name, ok, detail, ms: result.ms });
    }

    try {
        connection.end();
    } catch (_) {
        // a dead connection must not fail the suite that already ran
    }

    const failed = steps.filter((step) => !step.ok);
    return {
        key,
        name: spec.name,
        status: failed.length ? "failed" : "passed",
        detail: failed.length ? `${failed.length} of ${steps.length} steps failed` : `${steps.length} steps`,
        steps,
    };
}

(async () => {
    const results = [];
    for (const key of selected) {
        const result = await runSuite(key);
        results.push(result);
        // one write, not two: a driver that logs to stdout mid-connect used to land in
        // the middle of the line and swallow the suite name
        console.log(`${key.padEnd(14)} ${result.status.padEnd(8)} ${result.detail}`);
        if (result.status === "failed") {
            for (const step of result.steps.filter((step) => !step.ok)) {
                console.log(`  ${step.name}: ${step.detail}`);
            }
        }
    }

    const passed = results.filter((result) => result.status === "passed").length;
    const failed = results.filter((result) => result.status === "failed").length;
    const skipped = results.filter((result) => result.status === "skipped").length;
    console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);

    if (process.env.AIRDB_LIVE_JSON) {
        require("fs").writeFileSync(process.env.AIRDB_LIVE_JSON, JSON.stringify(results, null, 2));
    }
    process.exit(failed || (strict && skipped) ? 1 : 0);
})();
