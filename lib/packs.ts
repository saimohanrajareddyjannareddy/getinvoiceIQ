import type { SupabaseClient } from '@supabase/supabase-js'
import { toBase } from './recipes'

/*
 * Pack sizes and fixed-unit totals for invoice lines (sql/024).
 *
 *   One purchased unit = `packs` × `size` `unit`
 *     garlic "4/5", 1 ea (one bag)  -> 1 × 5 lb
 *     yogurt "4 × 1 lb", 1 case     -> 4 × 1 lb
 *
 * Fixed units: weight -> lb, liquid -> fl oz, count -> ct.
 */

export const PACK_UNITS = ['lb', 'oz', 'g', 'kg', 'gal', 'floz', 'l', 'ml', 'each'] as const
export type PackUnit = (typeof PACK_UNITS)[number]
export type FixedUnit = 'lb' | 'fl oz' | 'ct'

export interface Pack {
  /** Inner packs in one purchased unit (4 bags per case). */
  packs: number
  /** Size of one inner pack, in `unit`. */
  size: number
  unit: PackUnit
}

/** Lower-case, trimmed, single spaces. The same rule the database uses. */
export function normKey(s: string | null | undefined): string {
  return (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

export function packKey(vendor: string | null | undefined, item: string | null | undefined): string {
  return `${normKey(vendor)}|${normKey(item)}`
}

// Words as they appear on invoices and labels, with spaces removed, to unit.
const WORD_TO_UNIT: Record<string, PackUnit> = {
  lb: 'lb', lbs: 'lb', '#': 'lb',
  oz: 'oz', z: 'oz',
  floz: 'floz',
  g: 'g', gm: 'g', gr: 'g',
  kg: 'kg',
  gal: 'gal',
  l: 'l', lt: 'l', ltr: 'l',
  ml: 'ml',
  ct: 'each', cnt: 'each', pc: 'each', pcs: 'each', ea: 'each', each: 'each',
}

export function wordToUnit(word: string): PackUnit | null {
  return WORD_TO_UNIT[word.replace(/\s/g, '')] ?? null
}

const UNIT_RX = '(fl\\s?oz|lbs?|#|oz|kg|gal|ltr|lt|ml|gm|gr|g|l|ct|cnt|pcs?|ea|each|z)'

/**
 * Reads a pack from a product name, e.g. "PROD GARLC ASN 4/5" or
 * "PROD ONION YLW JMB 50 LB". The line's purchase unit decides how the
 * numbers are read: on a "case" line "4/5" is 4 bags of 5 lb; on an "each"
 * line it's one bag of 5 lb. Returns null when nothing is printed.
 */
export function suggestPack(name: string | null | undefined, purchaseUnit?: string | null): Pack | null {
  const s = (name ?? '').toLowerCase()
  const isCase = (purchaseUnit ?? '').toLowerCase() === 'case'
  let m = s.match(new RegExp(`(\\d+)\\s*[/x×]\\s*(\\d+(?:\\.\\d+)?)\\s*${UNIT_RX}(?![a-z])`))
  if (m) {
    const unit = wordToUnit(m[3])
    if (unit && Number(m[2]) > 0) {
      return { packs: isCase ? Number(m[1]) : 1, size: Number(m[2]), unit }
    }
  }
  m = s.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${UNIT_RX}(?![a-z])`))
  if (m) {
    const unit = wordToUnit(m[2])
    if (unit && Number(m[1]) > 0) return { packs: 1, size: Number(m[1]), unit }
  }
  return null
}

/**
 * Total of `units` purchased units, in the fixed unit.
 * Returns null if the pack is incomplete.
 */
export function fixedTotal(units: number, pack: Pack): { qty: number; unit: FixedUnit } | null {
  if (!(units > 0) || !(pack.packs > 0) || !(pack.size > 0)) return null
  const one = toBase(pack.packs * pack.size, pack.unit)
  if (!one) return null
  const total = one.base * units
  if (one.kind === 'g') return { qty: total / 453.592, unit: 'lb' }
  if (one.kind === 'ml') return { qty: total / 29.5735, unit: 'fl oz' }
  return { qty: total, unit: 'ct' }
}

/** How many purchased units an invoice line is. */
export function lineUnits(line: {
  purchase_unit?: string | null
  unit_qty?: number | null
  case_qty?: number | null
}): number {
  const cases = Number(line.case_qty ?? 0)
  const units = Number(line.unit_qty ?? 0)
  if ((line.purchase_unit ?? '').toLowerCase() === 'case') return cases > 0 ? cases : units
  return units > 0 ? units : cases
}

/** Pack sizes remembered for this restaurant, keyed by packKey(vendor, item). */
export async function fetchProductPackMap(
  sb: SupabaseClient,
  restaurantId: string
): Promise<Map<string, Pack>> {
  const map = new Map<string, Pack>()
  const { data, error } = await sb
    .from('product_packs')
    .select('vendor_key, item_key, pack_count, pack_size, pack_unit')
    .eq('restaurant_id', restaurantId)
  if (error) return map
  for (const r of (data ?? []) as {
    vendor_key: string
    item_key: string
    pack_count: number
    pack_size: number
    pack_unit: PackUnit
  }[]) {
    map.set(`${r.vendor_key}|${r.item_key}`, {
      packs: Number(r.pack_count),
      size: Number(r.pack_size),
      unit: r.pack_unit,
    })
  }
  return map
}

/** Saves a confirmed pack for a product from this vendor. */
export async function saveProductPack(
  sb: SupabaseClient,
  restaurantId: string,
  vendor: string | null | undefined,
  itemName: string,
  canonicalItemId: string | null,
  pack: Pack
): Promise<{ error: string | null }> {
  const { error } = await sb.from('product_packs').upsert(
    {
      restaurant_id: restaurantId,
      vendor_key: normKey(vendor),
      item_key: normKey(itemName),
      canonical_item_id: canonicalItemId,
      pack_count: pack.packs,
      pack_size: pack.size,
      pack_unit: pack.unit,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'restaurant_id,vendor_key,item_key' }
  )
  return { error: error ? error.message : null }
}
