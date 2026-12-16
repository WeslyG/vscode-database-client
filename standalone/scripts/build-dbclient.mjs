import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const standaloneRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(standaloneRoot, "..");

execFileSync(process.execPath, ["build.js"], { cwd: repoRoot, stdio: "inherit" });

// The webview configuration uses repository-relative entries and plugins.
process.chdir(repoRoot);
process.env.NODE_ENV = "production";
const { default: webpack } = await import("webpack");
const { default: configs } = await import("../../webpack.config.js");
const webview = configs.find(config => config.name === "webview");
webview.output.path = path.join(standaloneRoot, "out");
webview.output.clean = { keep: /^(extension\.js|runtime\.json)$/ };

const stats = await new Promise((resolve, reject) => {
  webpack(webview, (error, stats) => error ? reject(error) : resolve(stats));
});
console.log(stats.toString({ preset: "errors-warnings" }));
if (stats.hasErrors()) process.exitCode = 1;
