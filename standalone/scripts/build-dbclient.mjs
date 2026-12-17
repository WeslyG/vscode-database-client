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
const { default: HtmlWebpackPlugin } = await import("html-webpack-plugin");
const { default: configs } = await import("../../webpack.config.js");
const webview = configs.find(config => config.name === "webview");
webview.output.path = path.join(standaloneRoot, "out");
webview.output.clean = { keep: /^(extension\.js|runtime\.json)$/ };

// Generated pages already live in webview/. Rust rejects a parent segment
// in any resource suffix, even one that leads back into the same directory.
webview.plugins.push(compiler => {
  compiler.hooks.compilation.tap("StandaloneScripts", compilation => {
    HtmlWebpackPlugin.getHooks(compilation).beforeAssetTagGeneration.tap("StandaloneScripts", ({ assets }) => {
      assets.js = assets.js.map(src => src.replace(/^\.\.\/webview\/(js\/[\w.-]+\.js)$/, "$1"));
    });
  });
});

const stats = await new Promise((resolve, reject) => {
  webpack(webview, (error, stats) => error ? reject(error) : resolve(stats));
});
console.log(stats.toString({ preset: "errors-warnings" }));
if (stats.hasErrors()) process.exitCode = 1;
