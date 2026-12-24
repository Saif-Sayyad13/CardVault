# CardVault Security Architecture & Residual Risks

## Core Security Invariants
- **Pure domain engine (`src/domain/`):** Integer minor-unit currency math and `YYYY-MM-DD` dates only, with zero DOM, clock, storage, or network imports.
- **No full PANs:** Inputs reject Luhn-valid 13 to 19 digit card numbers and only store optional 4-digit suffixes (`last4`).
- **Local encryption:** Vault snapshots and `.ccvault` backups use Argon2id key derivation paired with AES-256-GCM authenticated encryption inside IndexedDB.
- **Zero telemetry:** No outbound network calls are permitted anywhere in application source outside the same-origin catalog loader.
- **Idle protection:** Unlocked sessions clear handle references and lock automatically after 5 minutes without pointer or keyboard activity.
- **Controlled offline updates:** `public/sw.js` caches only static shell assets and waits for explicit user approval (`APPROVE_UPDATE`) before activating a replacement cache.

## Known Residual Risks
- A compromised browser extension or malicious local process inspecting active browser memory while a vault is unlocked can observe decrypted state.
- Weak user passphrases reduce brute-force resistance of exported `.ccvault` backups.
- Clearing site data in the browser permanently removes local IndexedDB vault snapshots if no `.ccvault` export was saved.
