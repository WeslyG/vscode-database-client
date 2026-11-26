// Runs every test/*.test.js in its own process.
//
// Each file is a plain script that throws on failure, so isolation matters: they
// stub the vscode module and some of them monkey-patch globals. Running them in
// one process would let one file's stubs leak into the next.
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const dir = __dirname;
const files = fs
  .readdirSync(dir)
  .filter((name) => name.endsWith(".test.js"))
  .sort();

if (files.length === 0) {
  console.error("no test files found in " + dir);
  process.exit(1);
}

const failures = [];
for (const file of files) {
  const result = spawnSync(process.execPath, [path.join(dir, file)], {
    encoding: "utf8",
    cwd: path.resolve(dir, ".."),
  });
  if (result.status === 0) {
    process.stdout.write("ok   " + file + "\n");
  } else {
    failures.push({ file, output: (result.stdout || "") + (result.stderr || "") });
    process.stdout.write("FAIL " + file + "\n");
  }
}

if (failures.length > 0) {
  for (const { file, output } of failures) {
    console.error("\n--- " + file + " ---");
    console.error(output.trim());
  }
  console.error("\n" + failures.length + " of " + files.length + " test files failed");
  process.exit(1);
}

console.log("\n" + files.length + " test files passed");
