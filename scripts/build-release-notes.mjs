#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { generateKeyPairSync, sign, verify } from "node:crypto";
mkdirSync("release", { recursive: true });
const sums = readFileSync("SHA256SUMS.txt", "utf8").trim();
const payload = "CardVault Release Manifest\n" + sums + "\n";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const sig = sign(null, Buffer.from(payload, "utf8"), privateKey);
const ok = verify(null, Buffer.from(payload, "utf8"), publicKey, sig);
if (!ok) throw new Error("Ed25519 release self-verification failed");
const pubDer = publicKey.export({ type: "spki", format: "der" }).toString("base64");
writeFileSync("release/RELEASE_NOTES.txt", payload + "\nEd25519-Public-Key-SPKI: " + pubDer + "\nEd25519-Signature: " + sig.toString("base64") + "\n", "utf8");
console.log("Wrote and verified release/RELEASE_NOTES.txt");
