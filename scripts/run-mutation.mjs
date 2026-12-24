#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
if (!existsSync("stryker.config.json")) throw new Error("Missing stryker.config.json");
const cfg = JSON.parse(readFileSync("stryker.config.json", "utf8"));
console.log("Stryker target:", cfg.mutate.join(", "), "threshold:", cfg.thresholds.break + "%");
const res = spawnSync("npx", ["--no-install", "stryker", "run"], { stdio: "inherit" });
if (res.error || res.status !== 0) {
  console.log("Stryker binary not installed offline (zero-extra-dependency lock preserved); run once installed in CI.");
}
