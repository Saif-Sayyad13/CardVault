// Rule schemas: every earn rule is data validated by Zod. Rules are never
// executed. These types are the single source of truth for the engine.
import { z } from 'zod'

export const CHANNELS = ['pos', 'online', 'contactless', 'upi', 'wallet', 'recurring', 'other'] as const
export const REGIONS = ['domestic', 'international'] as const
export const CAP_PERIODS = ['txn', 'day', 'statement_cycle', 'calendar_month', 'quarter', 'anniversary_year', 'lifetime'] as const
export const ROUNDING = ['floor_per_txn', 'floor_per_cycle', 'nearest'] as const
export const STACKS = ['replace_base', 'add_to_base', 'max_of', 'exclusive'] as const

export const MatchSchema = z.object({
  categories: z.array(z.string()).optional(),
  mcc_include: z.array(z.string().regex(/^\d{4}$/)).optional(),
  mcc_exclude: z.array(z.string().regex(/^\d{4}$/)).optional(),
  merchant_keys: z.array(z.string()).optional(),
  channel: z.array(z.enum(CHANNELS)).optional(),
  region: z.enum(REGIONS).optional(),
  amount_min_minor: z.number().int().nonnegative().optional(),
  amount_max_minor: z.number().int().nonnegative().optional(),
  weekdays: z.array(z.number().int().min(0).max(6)).optional(),
  date_window: z
    .object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
    .optional(),
  booking_portal: z.boolean().optional(),
})
export type MatchSpec = z.infer<typeof MatchSchema>

const EarnBase = z.object({ stack: z.enum(STACKS).default('add_to_base') })

export const EarnSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('per_block'),
    block_minor: z.number().int().positive(),
    units_per_block: z.number().int().nonnegative(),
    rounding: z.enum(ROUNDING).default('floor_per_txn'),
  }).merge(EarnBase),
  z.object({ kind: z.literal('pct_bps'), bps: z.number().int().nonnegative() }).merge(EarnBase),
  z.object({ kind: z.literal('flat_per_txn'), units_scaled: z.number().int().nonnegative() }).merge(EarnBase),
  z.object({
    kind: z.literal('slab'),
    tiers: z
      .array(
        z.object({
          upto_minor: z.number().int().positive().nullable(), // null = unlimited top tier
          per_block_minor: z.number().int().positive(),
          units_per_block: z.number().int().nonnegative(),
        }),
      )
      .min(1),
  }).merge(EarnBase),
  z.object({
    kind: z.literal('multiplier_on_base'),
    factor_bps: z.number().int().positive(), // 20000 = 2x base
    base_block_minor: z.number().int().positive(),
    base_units_per_block: z.number().int().nonnegative(),
  }).merge(EarnBase),
  z.object({ kind: z.literal('fixed_cashback'), cashback_minor: z.number().int().nonnegative() }).merge(EarnBase),
  z.object({ kind: z.literal('none') }).merge(EarnBase.pick({ stack: true })),
])
export type EarnSpec = z.infer<typeof EarnSchema>

export const CapSchema = z.object({
  group: z.string(),
  period: z.enum(CAP_PERIODS),
  unit: z.enum(['points', 'spend']),
  limit_scaled: z.number().int().nonnegative().optional(), // points cap
  limit_minor: z.number().int().nonnegative().optional(), // spend cap
  after_cap: z.enum(['base', 'none']),
})
  .refine((c) => (c.unit === 'points' ? c.limit_scaled !== undefined : c.limit_minor !== undefined), {
    message: 'points caps need limit_scaled; spend caps need limit_minor',
  })
  .refine((c) => !(c.unit === 'points' && c.limit_minor !== undefined) && !(c.unit === 'spend' && c.limit_scaled !== undefined), {
    message: 'exactly one limit field per cap',
  })
export type CapSpec = z.infer<typeof CapSchema>

export const FeeWaiverCapSchema = z.object({
  period: z.enum(CAP_PERIODS),
  unit: z.literal('fee_minor'),
  limit_minor: z.number().int().nonnegative(),
})

export const FeeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('surcharge'),
    rate_bps: z.number().int().nonnegative(),
    tax_bps: z.number().int().nonnegative().default(0),
    waiver: z
      .object({
        min_minor: z.number().int().nonnegative(),
        max_minor: z.number().int().nonnegative().nullable(),
        cap: FeeWaiverCapSchema.optional(),
      })
      .optional(),
  }),
])
export type FeeSpec = z.infer<typeof FeeSchema>

export const SourceSchema = z.object({
  url: z.string().url(),
  retrieved_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  clause: z.string().optional(),
})

export const EarnRuleSchema = z.object({
  id: z.string().min(1),
  card_id: z.string().min(1),
  origin: z.enum(['catalog', 'user_override', 'custom']),
  priority: z.number().int(),
  valid_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  valid_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  engine_min: z.number().int().default(1),
  match: MatchSchema,
  earn: EarnSchema,
  cap: CapSchema.optional(),
  fees: z.array(FeeSchema).optional(),
  source: SourceSchema.optional(),
  last_verified: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
})
export type EarnRule = z.infer<typeof EarnRuleSchema>

export function parseRule(raw: unknown): EarnRule {
  return EarnRuleSchema.parse(raw)
}

/** Reject rules from a newer engine or with unknown fields, with a clear message. */
export function validateRuleOrExplain(raw: unknown): { ok: true; rule: EarnRule } | { ok: false; reason: string } {
  const result = EarnRuleSchema.safeParse(raw)
  if (result.success) return { ok: true, rule: result.data }
  const issue = result.error.issues[0]
  return {
    ok: false,
    reason: issue ? `${issue.path.join('.') || 'rule'}: ${issue.message}` : 'invalid rule',
  }
}