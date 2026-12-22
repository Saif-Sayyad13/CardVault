// Two-level category taxonomy mapping categories to MCC lists.
// Synthetic seed data; the real catalog ships this as JSON.

export type CategoryId = string

export type CategoryNode = {
  id: CategoryId
  label: string
  parent?: CategoryId
  mccs: string[]
}

export const TAXONOMY: CategoryNode[] = [
  { id: 'fuel', label: 'Fuel', mccs: ['5541', '5542', '5983', '5551', '5986'] },
  { id: 'grocery', label: 'Grocery', mccs: ['5411', '5422', '5441', '5451', '5499'] },
  { id: 'dining', label: 'Dining', mccs: ['5812', '5813', '5814'] },
  { id: 'utilities', label: 'Utilities', mccs: ['4900', '4812', '4814'] },
  { id: 'bills', label: 'Bills & Recharges', mccs: ['4816', '4899', '5968'] },
  { id: 'medical', label: 'Medical & Pharmacy', mccs: ['5912', '8011', '5976'] },
  { id: 'travel', label: 'Travel', mccs: ['3000', '3001', '3005', '3006', '3007', '3008', '3009', '3010', '3011', '3012', '3013', '3014', '3015', '3016', '3017', '3018', '3019', '3020', '3021', '3022', '3023', '3024', '3025', '3026', '3027', '3028', '3029', '3030', '3031', '3032', '3033', '3034', '3035', '3036', '3037', '3038', '3039', '3040', '3041', '3042', '3043', '3044', '3045', '3046', '3047', '3048', '3049', '3050', '3051', '3052', '3053', '3054', '3055', '3056', '3057', '3058', '3059', '3060', '3061', '3062', '3063', '3064', '3065', '3066', '3067', '3068', '3069', '3070', '3071', '3072', '3073', '3074', '3075', '3076', '3077', '3078', '3079', '3080', '3081', '3082', '3083', '3084', '3085', '3086', '3087', '3088', '3089', '3090', '3091', '3092', '3093', '3094', '3095', '3096', '3097', '3098', '3099', '4722'] },
  { id: 'flights', label: 'Flights', parent: 'travel', mccs: ['3006', '3007', '3008', '3009', '3010', '3011', '3012', '3013', '3014', '3015', '3016', '3017', '3018', '3019', '3020', '3021', '3022', '3023', '3024', '3025', '3026', '3027', '3028', '3029', '3030', '3031', '3032', '3033', '3034', '3035', '3036', '3037', '3038', '3039', '3040', '3041', '3042', '3043', '3044', '3045', '3046', '3047', '3048', '3049', '3050', '3051', '3052', '3053', '3054', '3055', '3056', '3057', '3058', '3059', '3060', '3061', '3062', '3063', '3064', '3065', '3066', '3067', '3068', '3069', '3070', '3071', '3072', '3073', '3074', '3075', '3076', '3077', '3078', '3079', '3080', '3081', '3082', '3083', '3084', '3085', '3086', '3087', '3088', '3089', '3090', '3091', '3092', '3093', '3094', '3095', '3096', '3097', '3098', '3099'] },
  { id: 'online_shopping', label: 'Online Shopping', mccs: ['5311', '5399', '5651', '5661', '5681', '5691', '5697', '5698', '5699'] },
  { id: 'entertainment', label: 'Entertainment', mccs: ['7832', '7841', '7922', '7929', '7993', '5815', '5816', '5817', '5818'] },
  { id: 'other', label: 'Other', mccs: [] },
]

const BY_ID = new Map(TAXONOMY.map((c) => [c.id, c]))
const MCC_TO_CATEGORY = new Map<string, CategoryId>()
for (const cat of TAXONOMY) {
  for (const mcc of cat.mccs) {
    // First (most specific / first-declared) category wins; children listed after parents.
    if (!MCC_TO_CATEGORY.has(mcc)) MCC_TO_CATEGORY.set(mcc, cat.id)
  }
}

export function categoryExists(id: CategoryId): boolean {
  return BY_ID.has(id)
}

export function categoryLabel(id: CategoryId): string {
  return BY_ID.get(id)?.label ?? id
}

/** Resolve an MCC to its category, if known. */
export function categoryForMcc(mcc: string): CategoryId | null {
  return MCC_TO_CATEGORY.get(mcc) ?? null
}

/** True when a transaction's category matches the rule's category list. */
export function categoriesMatch(ruleCategories: string[] | undefined, txnCategory: CategoryId, txnMcc: string | null): boolean {
  if (ruleCategories === undefined || ruleCategories.length === 0) return true // no category condition = matches all
  if (ruleCategories.includes(txnCategory)) return true
  if (txnMcc !== null) {
    const resolved = categoryForMcc(txnMcc)
    if (resolved !== null && ruleCategories.includes(resolved)) return true
  }
  return false
}