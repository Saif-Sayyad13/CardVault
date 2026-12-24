#!/usr/bin/env node
import { readFileSync } from "node:fs";
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const allowedDeps = new Set(["@noble/hashes", "@types/sql.js", "react", "react-dom", "sql.js", "zod"]);
const deps = Object.keys(pkg.dependencies || {});
const unexpected = deps.filter((d) => !allowedDeps.has(d));
if (unexpected.length > 0) {
  console.error("Unexpected runtime dependencies:", unexpected.join(", "));
  process.exit(1);
}
const installScripts = [];
for (const [name, meta] of Object.entries(lock.packages || {})) {
  if (name && meta && meta.hasInstallScript) installScripts.push(name);
}
console.log("Dependency allow-list OK (" + deps.length + " runtime deps). Packages flagging hasInstallScript: " + installScripts.length);
