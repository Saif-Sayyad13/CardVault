import { describe, it, expect } from "vitest"
import { SPEC_V2_MIGRATION_SQL, SCHEMA_V1 } from "../../src/storage/db-schema"
import { serializeCcv1Envelope, parseCcv1Envelope } from "../../src/storage/ccv1-envelope"

describe("v2 live tables and CCV1 envelope serialization", () => {
  it("keeps custom 0..31 statement_day check and defines STRICT v2 ledger and merchant_memory tables", () => {
    expect(SCHEMA_V1).toContain("CHECK (statement_day BETWEEN 0 AND 31)")
    expect(SPEC_V2_MIGRATION_SQL).toContain("CREATE TABLE IF NOT EXISTS points_ledger")
    expect(SPEC_V2_MIGRATION_SQL).toContain("CREATE TABLE IF NOT EXISTS merchant_memory")
  })

  it("round-trips CCV1 envelope JSON and rejects non-CCV1 magic", () => {
    const raw = serializeCcv1Envelope({ magic: "CCV1", vault_id: "v-test", gen: 1 })
    expect(parseCcv1Envelope(raw).vault_id).toBe("v-test")
    expect(() => parseCcv1Envelope(JSON.stringify({ magic: "BAD" }))).toThrow(/Invalid CCV1/)
  })
})
