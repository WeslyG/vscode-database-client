import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const standaloneRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function runtimePackageJson(packageDir) {
  const sourcePackageJson = JSON.parse(fs.readFileSync(path.join(packageDir, "package.json"), "utf8"));
  const packageJson = {
    name: sourcePackageJson.name,
    version: sourcePackageJson.version,
    type: sourcePackageJson.type,
    main: sourcePackageJson.main
  };

  if (sourcePackageJson.types) {
    packageJson.types = sourcePackageJson.types;
  }
  if (sourcePackageJson.dependencies) {
    packageJson.dependencies = sourcePackageJson.dependencies;
  }

  return packageJson;
}

function copyRuntimePackage(packagedNodeModulesRoot, packageName, sourceRelativePath) {
  const sourcePackageDir = path.join(standaloneRoot, sourceRelativePath);
  const targetPackageDir = path.join(packagedNodeModulesRoot, ...packageName.split("/"));

  fs.accessSync(path.join(sourcePackageDir, "dist/index.js"));

  fs.mkdirSync(targetPackageDir, { recursive: true });
  fs.writeFileSync(
    path.join(targetPackageDir, "package.json"),
    `${JSON.stringify(runtimePackageJson(sourcePackageDir), null, 2)}\n`
  );
  fs.cpSync(path.join(sourcePackageDir, "dist"), path.join(targetPackageDir, "dist"), {
    recursive: true,
    force: true,
    dereference: true
  });
}

export function stageHostDependencies(packagedNodeModulesRoot) {
  copyRuntimePackage(packagedNodeModulesRoot, "@dbclient-standalone/protocol", "protocol");
  copyRuntimePackage(packagedNodeModulesRoot, "@dbclient-standalone/vscode-shim", "vscode-shim");
}
