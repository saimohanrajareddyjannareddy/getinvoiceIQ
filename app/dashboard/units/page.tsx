'use client'

import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useRestaurant } from '@/lib/restaurant'
import { isNonFood } from '@/lib/food-cost'
import {
  effectiveBuyUnit,
  fetchCanonicalItems,
  fetchIngredientCosts,
  fetchIngredientSettings,
  fetchInvoicedItemIds,
  toBase,
  usableCostPerBase,
  UNIT_SIZE_UNITS,
  type CanonicalItem,
  type IngredientCost,
  type IngredientSetting,
} from '@/lib/recipes'

/*
 * Units & conversions — one place for everything that turns what the
 * restaurant buys into what the kitchen uses:
 *   1 invoice unit = [amount] [unit]    (a 35 lb jug, a 3 oz bunch)
 *   1 case         = [n] [default unit] (4 gal per case)
 *   Usable %       = what's left after trimming
 * Lists only what this restaurant has bought in the last 90 days.
 */

type Row = {
  item: CanonicalItem
  cost: IngredientCost | undefined
  setting: IngredientSetting | undefined
}
type Draft = { size: string; sizeUnit: string; pack: string; yieldPct: string }

const card = 'rounded-[14px] border border-ink/[0.08] bg-cream-surface p-[22px]'
const input =
  'w-[84px] rounded-md border border-ink/15 bg-cream-surface px-2 py-1 text-right font-mono text-[13px] text-ink'
const select =
  'rounded-md border border-ink/15 bg-cream-surface px-1 py-1 text-[12px] text-ink'

const money = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Price per one display unit (e.g. per lb) from a cost per base unit. */
function perUnit(costPerBase: number | null, unit: string | null): number | null {
  if (costPerBase == null || !unit) return null
  const one = toBase(1, unit)
  return one ? costPerBase * one.base : null
}

/** Display unit for the price: weight shows per lb, liquids per gal, counts per ct. */
function displayUnit(cost: IngredientCost | undefined, fallback: string | null): string | null {
  if (cost?.baseKind === 'g') return 'lb'
  if (cost?.baseKind === 'ml') return 'gal'
  if (cost?.baseKind === 'each') return 'ct'
  return fallback
}

export default function UnitsPage() {
  const { current } = useRestaurant()
  const restaurantId = current?.id ?? null
  const reqSeq = useRef(0)

  const [rows, setRows] = useState<Row[]>([])
  const [defaultUnit, setDefaultUnit] = useState<Record<string, string | null>>({})
  const [missing, setMissing] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  async function load() {
    if (!restaurantId) return
    const seq = ++reqSeq.current
    const stale = () => seq !== reqSeq.current
    const canon = await fetchCanonicalItems(supabase)
    const [settingsRes, invoicedIds] = await Promise.all([
      fetchIngredientSettings(supabase, restaurantId),
      fetchInvoicedItemIds(supabase, restaurantId),
    ])
    if (stale()) return
    const costs = await fetchIngredientCosts(supabase, restaurantId, canon, settingsRes.settings)
    if (stale()) return

    const list: Row[] = canon
      .filter((c) => invoicedIds.has(c.id))
      .filter((c) => !isNonFood(c.category))
      .map((item) => ({
        item,
        cost: costs.get(item.name),
        setting: settingsRes.settings.get(item.id),
      }))
      .sort((a, b) => a.item.name.localeCompare(b.item.name))

    setDefaultUnit(Object.fromEntries(canon.map((c) => [c.id, c.default_unit])))
    setMissing(settingsRes.missing)
    setRows(list)
    setLoading(false)
  }

  useEffect(() => {
    if (!restaurantId) return
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load reads current state; restaurantId is its input
  }, [restaurantId])

  // What is saved for this item (the baseline for "unsaved changes").
  const savedDraft = (r: Row): Draft => {
    const s = r.setting
    return {
      size: s?.unitSize != null ? String(s.unitSize) : '',
      sizeUnit: s?.unitSizeUnit ?? 'lb',
      pack: s?.packQty != null ? String(s.packQty) : '',
      yieldPct: s ? String(s.yieldPct) : '100',
    }
  }
  // What the user is typing, or the saved values if nothing is typed.
  const draftFor = (r: Row): Draft => drafts[r.item.id] ?? savedDraft(r)

  async function save(r: Row) {
    const d = draftFor(r)
    const size = d.size.trim() === '' ? null : Number(d.size)
    const pack = d.pack.trim() === '' ? null : Number(d.pack)
    const yieldPct = Number(d.yieldPct)
    if (size != null && !(size > 0)) return setError(`${r.item.name}: “1 invoice unit =” must be above 0, or empty.`)
    if (pack != null && !(pack > 0)) return setError(`${r.item.name}: “1 case =” must be above 0, or empty.`)
    if (!(yieldPct > 0 && yieldPct <= 100)) return setError(`${r.item.name}: usable % must be between 1 and 100.`)
    setError(null)
    setSaving(r.item.id)
    // All four columns are written together, so nothing is left stale.
    const { error: err } = await supabase.from('ingredient_settings').upsert(
      {
        restaurant_id: restaurantId,
        canonical_item_id: r.item.id,
        unit_size: size,
        unit_size_unit: size != null ? d.sizeUnit : null,
        pack_qty: pack,
        yield_pct: yieldPct,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'restaurant_id,canonical_item_id' }
    )
    setSaving(null)
    if (err) return setError(`Couldn’t save ${r.item.name}: ${err.message}`)
    setDrafts((p) => {
      const next = { ...p }
      delete next[r.item.id]
      return next
    })
    load()
  }

  if (!restaurantId) return null

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6">
      <div className="mt-6">
        <h1 className="font-serif text-[28px] text-ink">Units & conversions</h1>
        <p className="mt-1 max-w-2xl text-[13.5px] text-ink-muted">
          Set once what each item really is, so every invoice converts the same way.
          <strong className="text-ink-2"> 1 invoice unit</strong>: what one line on the invoice holds (a 35 lb jug, a 3 oz bunch).
          <strong className="text-ink-2"> 1 case</strong>: how many units a case holds.
          <strong className="text-ink-2"> Usable %</strong>: what’s left after trimming. Recipes use this page’s numbers.
          Shows items bought in the last 90 days.
        </p>
      </div>

      {missing && (
        <div className="mt-4 rounded-[10px] border border-terracotta/30 bg-terracotta/[0.08] px-4 py-3 text-[13px] text-ink">
          <span className="font-semibold text-terracotta">One setup step:</span> run{' '}
          <span className="font-mono">sql/020_ingredient_settings.sql</span> and{' '}
          <span className="font-mono">sql/021_unit_size.sql</span> in the Supabase SQL editor to save these.
        </div>
      )}
      {error && (
        <div className="mt-4 rounded-[10px] border border-terracotta/30 bg-terracotta/[0.08] px-4 py-3 text-[13px] text-ink">
          {error}
        </div>
      )}

      <div className={`${card} mt-6`}>
        {loading ? (
          <p className="text-[13px] text-ink-muted">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-[13px] text-ink-muted">
            No items yet. They appear here once invoices with line items are approved.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-[13.5px]">
              <thead>
                <tr className="border-b border-ink/[0.08] text-[12px] uppercase tracking-wide text-ink-muted">
                  <th className="py-2 pr-3 font-medium">Ingredient</th>
                  <th className="px-3 py-2 text-right font-medium">Bought at</th>
                  <th className="px-3 py-2 text-left font-medium">1 invoice unit =</th>
                  <th className="px-3 py-2 text-left font-medium">1 case =</th>
                  <th className="px-3 py-2 text-right font-medium">Usable</th>
                  <th className="px-3 py-2 text-right font-medium">Real cost</th>
                  <th className="py-2 pl-3" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const d = draftFor(r)
                  const unit = displayUnit(r.cost, effectiveBuyUnit(r.item, r.setting))
                  const bought = perUnit(r.cost?.costPerBase ?? null, unit)
                  const typed = Number(d.yieldPct)
                  const real =
                    r.cost && r.cost.costPerBase != null
                      ? perUnit(
                          usableCostPerBase({
                            ...r.cost,
                            yieldPct: typed > 0 && typed <= 100 ? typed : r.cost.yieldPct,
                          }),
                          unit
                        )
                      : null
                  const saved = savedDraft(r)
                  const dirty =
                    d.size !== saved.size || d.sizeUnit !== saved.sizeUnit || d.pack !== saved.pack || d.yieldPct !== saved.yieldPct
                  const caseUnit = defaultUnit[r.item.id] ?? ''
                  return (
                    <tr key={r.item.id} className="border-b border-ink/[0.05] last:border-0">
                      <td className="py-2 pr-3 font-medium text-ink">{r.item.name}</td>
                      <td className="px-3 py-2 text-right font-mono text-ink-3">
                        {bought != null ? `${money(bought)}/${unit}` : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <input
                          aria-label={`${r.item.name}: amount in one invoice unit`}
                          inputMode="decimal"
                          className={input}
                          placeholder="—"
                          value={d.size}
                          onChange={(e) => setDrafts((p) => ({ ...p, [r.item.id]: { ...d, size: e.target.value } }))}
                        />
                        <select
                          aria-label={`${r.item.name}: unit of one invoice unit`}
                          className={`ml-1 ${select}`}
                          value={d.sizeUnit}
                          onChange={(e) => setDrafts((p) => ({ ...p, [r.item.id]: { ...d, sizeUnit: e.target.value } }))}
                        >
                          {UNIT_SIZE_UNITS.map((u) => (
                            <option key={u} value={u}>{u === 'each' ? 'ct' : u}</option>
                          ))}
                        </select>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <input
                          aria-label={`${r.item.name}: units in one case`}
                          inputMode="decimal"
                          className={input}
                          placeholder="—"
                          value={d.pack}
                          onChange={(e) => setDrafts((p) => ({ ...p, [r.item.id]: { ...d, pack: e.target.value } }))}
                        />
                        <span className="ml-1 text-[12px] text-ink-muted">{caseUnit}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <input
                          aria-label={`${r.item.name}: usable percent`}
                          inputMode="decimal"
                          className={input}
                          value={d.yieldPct}
                          onChange={(e) => setDrafts((p) => ({ ...p, [r.item.id]: { ...d, yieldPct: e.target.value } }))}
                        />
                        <span className="ml-1 text-[12px] text-ink-muted">%</span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-ink">
                        {real != null ? `${money(real)}/${unit}` : '—'}
                      </td>
                      <td className="py-2 pl-3 text-right">
                        <button
                          type="button"
                          disabled={!dirty || saving === r.item.id}
                          onClick={() => save(r)}
                          className="rounded-md bg-pop px-3 py-1 text-[12.5px] font-semibold text-white disabled:opacity-30"
                        >
                          {saving === r.item.id ? 'Saving…' : 'Save'}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
