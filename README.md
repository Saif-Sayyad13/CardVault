# CardVault

Local-first, zero-backend PWA that recommends the best credit card for a
purchase and tracks caps, bills and reward points. See the master spec for the
full design. This README records build status and the engineering decisions
made while implementing it.

## Status

- **Phase 0 (foundation)** — done. Vite + React + TS strict (`noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`), CSP meta tag + `_headers`, leak gate, boundary
  lint, Playwright network trap. All gates verified, including negative tests
  (intentional leaks fail the build with exit 1; DOM access in `src/domain` fails).
- **Phase 1 (domain engine)** — implemented; golden + property test suites
  written (verification run pending — see status note below):
  - `src/domain/money.ts` — integer minor units, currency exponents (0/2/3 decimals),
    Indian digit grouping, bps helpers.
  - `src/domain/dates.ts` — clamping, cycles, both due modes, float days, pay-by.
  - `src/domain/taxonomy.ts` — two-level categories → MCC mapping.
  - `src/domain/schema.ts` — Zod rule schemas (data, never executed).
  - `src/domain/evaluator.ts` — all earn kinds, stacking, straddling caps,
    fees with waiver bands, full trace.
  - `src/domain/caps.ts` — cap-used replay + manual baselines.
  - `src/domain/recommend.ts` — ranking, utilization penalty, confidence, skips.
  - `src/domain/split.ts` — segment water-filling + waiver-band-edge candidates.
  - `src/domain/matrix.ts` — category matrix, month planner, missed-value report.
  - Golden tests (hand-computed), property tests (fast-check, 10,000+ cases).

## Documented semantic decisions

1. **Cycle boundary.** A purchase belongs to the first cycle whose statement
   date is *on or after* the purchase date (spec wording), so a purchase on the
   statement day bills in the cycle ending that day.
2. **Stacking.** The base component is the lowest-priority `replace_base` rule.
   `add_to_base` rules stack on top of it and earn on the **full amount**;
   `exclusive` replaces everything; `max_of` keeps whichever of base vs the
   rule is worth more.
3. **Cap straddle with `add_to_base`.** The base component already earns on the
   full amount, so the straddle branch only adds the bonus portion up to the
   cap — no double-counting. With `replace_base` (the capped rule *is* the
   base), `after_cap: "base"` has no separate fallback rate and earns nothing
   beyond the cap.
4. **Fees apply to every matched rule**, including `earn: "none"` rules
   (surcharges on excluded categories, e.g. fuel) and rules overridden by
   stacking. Tax is charged on the fee actually charged (after waiver).
5. **Split planner.** Value per card is probed at cap boundaries to build
   segments; marginal rates are compared with exact BigInt cross-multiplication
   (no float in money math). Waiver-band edges are tested as explicit split
   candidates because they break concavity. A split is only returned when its
   gain beats `minSplitGainMinor` (default ₹20).
6. **Cap baselines.** A manual cap check-in is authoritative on its date;
   logged spends replay through the engine and `max()` keeps usage from being
   under-reported.
7. **Utilization penalty.** Zero below the soft threshold, linear to the hard
   threshold, magnitude `utilPenaltyBps` of the purchase amount at the hard
   threshold (default 50 bps). Cards projected above the hard limit are
   skipped, never penalized into the ranking.
8. **Float value.** Rupees only when `opportunityRateBps > 0`; otherwise float
   is a displayed tie-breaker (spec: it must not silently inflate value).

## Known simplifications (to revisit in later phases)

- Cap replay in `computeCapState` re-evaluates every logged transaction on
  every call. Correct and deterministic, but Phase 1's perf gate (20 ms with
  20,000 transactions) will need an incremental cache before Phase 8.
- Slab `periodSpendMinor` during replay uses 0 per transaction; the query path
  passes the true calendar-month spend. Slab + history interaction gets a
  dedicated golden test in Phase 4.
- `anniversary_year` period keys are not computed yet (no anniversaryMonth
  wiring); the period key falls back to a stable placeholder. Phase 4.
- Offers and milestones score 0 (fields reserved in the types). Phase 6/7.
- The Playwright network trap requires `npx playwright install chromium` once.

## Commands

```bash
npm run check      # typecheck + boundaries + tests + leak gate
npm run typecheck
npm test
npm run leak-gate
npm run boundaries
npm run build
npx playwright test   # network trap (needs a browser install)
```

## Hard rules (from the spec, enforced)

1. No network access except same-origin GET of the app's own files.
2. Never store or accept a full card number, CVV, expiry, PIN, OTP or password
   (leak gate + Luhn check).
3. `src/domain` is pure TypeScript (boundary lint).
4. Money = integer minor units; points = integers scaled by 100; dates =
   `YYYY-MM-DD` strings.
5. Rules are data, validated by schema, interpreted — never executed.
6. Synthetic fixtures only. No real statements or card details, ever.