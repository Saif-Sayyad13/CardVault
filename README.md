# CardVault

Local-first, zero-backend credit card reward recommender, cycle radar, points ledger, and encrypted vault PWA. CardVault is a decision aid, not financial advice; the bank statement always wins.

## What It Does

- **Which Card:** Enter a spend amount (in integer minor units, displayed with `en-IN` grouping), pick a remembered category chip, toggle Offline or Online, and rank eligible cards by net value, float days, pay-by date, utilization shift, split-spend advice, skipped-card reasons, and expandable rule trace, with one-tap spend logging.
- **Dashboard:** Attention warnings for shared bank limits reaching the 30% soft threshold, category-by-card net value matrix at ₹1,000, ₹5,000, and ₹20,000 ticket sizes, missed-value replay, and monthly budget allocation.
- **Radar:** 7, 14, and 30-day cash-needed view, customizable statement day (`0–31`) and due value (`0–60`), recurring-bill recommendations, negative refund logging, manual cap check-in baselines, statement gap check, and privacy-safe `.ics` calendar export with `-5d` and `-2d` `VALARM` reminders.
- **Points:** Conservative, typical, and optimistic valuation modes, redemption advisor with 90-day staleness flags, earn-rate leaderboard per ₹100, and FEFO points ledger entries with 60-day expiry warnings.
- **Wallet:** Optional 4-digit `last4` only (Luhn-valid 13–19 digit card numbers are rejected), 6-question custom-card wizard, local alert text parser with PAN scrubbing, merchant memory and live rule tester, privacy mode toggle, auto-lock (5 minutes idle or 30 seconds in a hidden tab), encrypted `.ccvault` export/import, `CCV1` recovery/passphrase re-wrap panel, three-way catalog merge and devaluation replay, and sanitized rule-pack export preview.

## How It Works

- **Pure Domain Layer (`src/domain/`):** Deterministic TypeScript with integer minor-unit money, scaled integer points (`x100`), and `YYYY-MM-DD` dates. Boundary checks (`scripts/lint-boundaries.mjs`) forbid DOM, storage, and network imports inside `src/domain/`.
- **Encrypted Local Storage (`src/storage/`):** In-memory SQLite WASM inside a Web Worker (`src/storage/worker.ts`) running `SCHEMA_V1` and `SPEC_V2_MIGRATION_SQL`, persisted as numbered Argon2id + AES-256-GCM snapshots in IndexedDB with Web Locks single-writer protection. Private signing keys under `.keys/` are gitignored and never uploaded.
- **Offline PWA & Release Integrity:** `scripts/build-sw.mjs` syncs all built static assets into `dist/sw.js` and `public/sw.js` with a content hash prefix. Builds ship with `SBOM.json`, `SHA256SUMS.txt`, `SECURITY.md`, Ed25519-signed `release/RELEASE_NOTES.txt`, `release/release-pubkey.spki.b64`, and `release/cardvault-dist.zip`.

## Local Commands

```bash
npm ci --ignore-scripts
npm run check
npm run build
node scripts/build-sw.mjs
npx vite preview --port 4177 --strictPort --open
```

To run the Playwright E2E suite (including the same-origin GET trap, PAN guardrail, 360 px mobile check, and cold offline reload):

```bash
npx playwright test tests/e2e/vault-flow.spec.ts tests/e2e/offline-pwa.spec.ts tests/e2e/offline-reload.spec.ts tests/e2e/a11y-smoke.spec.ts
```

## Automatic GitHub Backup on Future Updates

A local `.git/hooks/post-commit` hook runs `git push origin main` after each commit so future updates sync straight to GitHub.
