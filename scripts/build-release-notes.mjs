#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

mkdirSync(".keys", { recursive: true });
mkdirSync("release", { recursive: true });

const privPath = ".keys/release-ed25519.pem";
const pubPath = ".keys/release-ed25519.pub.pem";
let privateKey;
let publicKey;

if (existsSync(privPath) && existsSync(pubPath)) {
  privateKey = createPrivateKey(readFileSync(privPath, "utf8"));
  publicKey = createPublicKey(readFileSync(pubPath, "utf8"));
} else {
  const pair = generateKeyPairSync("ed25519");
  privateKey = pair.privateKey;
  publicKey = pair.publicKey;
  writeFileSync(privPath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  writeFileSync(pubPath, publicKey.export({ type: "spki", format: "pem" }), "utf8");
}

const sums = readFileSync("SHA256SUMS.txt", "utf8").trim();
const payload = "CardVault Release Manifest\n" + sums + "\n";
const sig = sign(null, Buffer.from(payload, "utf8"), privateKey);
if (!verify(null, Buffer.from(payload, "utf8"), publicKey, sig)) {
  throw new Error("Pinned Ed25519 release signature verification failed");
}
const pubSpkiB64 = publicKey.export({ type: "spki", format: "der" }).toString("base64");
writeFileSync("release/release-pubkey.spki.b64", pubSpkiB64 + "\n", "utf8");
writeFileSync(
  "release/RELEASE_NOTES.txt",
  payload + "\nEd25519-Public-Key-SPKI: " + pubSpkiB64 + "\nEd25519-Signature: " + sig.toString("base64") + "\n",
  "utf8"
);
console.log("Signed and verified release/RELEASE_NOTES.txt with pinned Ed25519 key");
