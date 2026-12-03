'use client'
import { useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { ArrowLeft, Printer, Trash2 } from 'lucide-react'
import {
  PACK_UNITS,
  fetchProductPackMap,
  fixedTotal,
  lineUnits,
  packKey,
  saveProductPack,
  suggestPack,
  type FixedUnit,
  type Pack,
  type PackUnit,
} from '@/lib/packs'

type Line = {
  id: string
  item_name: string
  display_name: string | null
  category: string
  purchase_unit: string | null
  unit_qty: number
  case_qty: number
  unit_price: number
  total: number
  canonical_item_id: string | null
  pack_count: number | null
  pack_size: number | null
  pack_unit: PackUnit | null
  fixed_qty: number | null
  fixed_unit: FixedUnit | null
  canonical_items: { name: string; default_unit: string | null } | null
}
type Header = {
  restaurant_id: string
  invoice_date: string
  invoice_number: string
  vendor: string
  total: number
}

type Source = 'saved' | 'remembered' | 'from name' | 'needs pack'
type Resolved = { pack: Pack | null; source: Source }
type Draft = { packs: string; size: string; unit: PackUnit }

const CATEGORY_COLORS: Record<string, string> = {
  Proteins: 'bg-red-100 text-red-700',
  Produce: 'bg-green-100 text-green-700',
  Dairy: 'bg-blue-100 text-blue-700',
  'Dry Goods': 'bg-yellow-100 text-yellow-700',
  Beverages: 'bg-cyan-100 text-cyan-700',
  Packaging: 'bg-gray-100 text-gray-600',
  Cleaning: 'bg-teal-100 text-teal-700',
  Credits: 'bg-rose-100 text-rose-700',
  Other: 'bg-amber-100 text-amber-700',
}

const SOURCE_LABEL: Record<Source, string> = {
  saved: 'saved',
  remembered: 'remembered',
  'from name': 'from name',
  'needs pack': 'enter pack',
}
const SOURCE_STYLE: Record<Source, string> = {
  saved: 'bg-green-100 text-green-700',
  remembered: 'bg-green-100 text-green-700',
  'from name': 'bg-blue-100 text-blue-700',
  'needs pack': 'bg-amber-100 text-amber-800',
}

function qtyLabel(line: Line): string {
  const unit = (line.purchase_unit || '').toLowerCase()
  const fallback = (line.canonical_items?.default_unit || '').toLowerCase()
  const q = line.unit_qty
  const c = line.case_qty
  if ((unit === 'lb' || unit === 'lbs') && q) return `${q} lb`
  if (unit === 'case' && c) return `${c} case`
  if ((unit === 'each' || unit === 'ea') && q) return `${q} ea`
  if (unit && unit !== 'case' && q) return `${q} ${unit}`
  if (q && fallback) return `${q} ${fallback}`
  if (q) return `${q}`
  if (c) return `${c} case`
  return '—'
}

function fmtQty(n: number): string {
  return n >= 100 ? Math.round(n).toLocaleString('en-US') : (Math.round(n * 100) / 100).toLocaleString('en-US')
}

export default function InvoiceDetailPage() {
  const { id } = useParams()
  const router = useRouter()
  const [header, setHeader] = useState<Header | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [memory, setMemory] = useState<Map<string, Pack>>(new Map())
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [packError, setPackError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [deleting, setDeleting] = useState(false)
  const [deleteNotice, setDeleteNotice] = useState('')

  useEffect(() => {
    Promise.all([
      supabase.from('invoice_headers').select('*').eq('id', id).single(),
      supabase.from('invoice_lines')
        .select('*, canonical_items!canonical_item_id(name, default_unit)')
        .eq('header_id', id).order('total', { ascending: false }),
    ]).then(async ([{ data: h }, { data: l }]) => {
      setHeader(h)
      setLines((l as Line[]) || [])
      setLoading(false)
      if (h?.restaurant_id) {
        setMemory(await fetchProductPackMap(supabase, h.restaurant_id))
      }
    })
  }, [id])

  // Pack for a line: what was saved on it, then what was remembered for this
  // product from this vendor, then what the name prints, then "enter pack".
  function resolve(line: Line): Resolved {
    if (line.pack_count && line.pack_size && line.pack_unit) {
      return { pack: { packs: Number(line.pack_count), size: Number(line.pack_size), unit: line.pack_unit }, source: 'saved' }
    }
    const remembered = header ? memory.get(packKey(header.vendor, line.item_name)) : undefined
    if (remembered) return { pack: remembered, source: 'remembered' }
    const fromName = suggestPack(line.item_name, line.purchase_unit)
    if (fromName) return { pack: fromName, source: 'from name' }
    return { pack: null, source: 'needs pack' }
  }

  function draftFor(line: Line, r: Resolved): Draft {
    return drafts[line.id] ?? {
      packs: r.pack ? String(r.pack.packs) : '',
      size: r.pack ? String(r.pack.size) : '',
      unit: r.pack?.unit ?? 'lb',
    }
  }

  async function confirmLine(line: Line) {
    if (!header) return
    const d = draftFor(line, resolve(line))
    const packs = Number(d.packs)
    const size = Number(d.size)
    if (!(packs > 0) || !(size > 0)) {
      setPackError(`${line.display_name || line.item_name}: enter the packs (1 or more) and the size of each.`)
      return
    }
    const pack: Pack = { packs, size, unit: d.unit }
    const fixed = fixedTotal(lineUnits(line), pack)
    if (!fixed) {
      setPackError(`${line.display_name || line.item_name}: couldn’t work out the total. Check the pack.`)
      return
    }
    setPackError(null)
    setSaving(line.id)
    const { data: updated, error } = await supabase
      .from('invoice_lines')
      .update({
        pack_count: pack.packs,
        pack_size: pack.size,
        pack_unit: pack.unit,
        fixed_qty: Math.round(fixed.qty * 1000) / 1000,
        fixed_unit: fixed.unit,
      })
      .eq('id', line.id)
      .select('id')
    if (error) {
      setSaving(null)
      setPackError(
        error.message.includes('pack_count') || error.message.includes('fixed_')
          ? 'Pack fields are missing. Run sql/024_invoice_line_packs.sql in the Supabase SQL editor, then confirm again.'
          : `Couldn’t save: ${error.message}`
      )
      return
    }
    // An update the database blocks returns no error and no rows, so check for that.
    if (!updated || updated.length === 0) {
      setSaving(null)
      setPackError(
        'Not saved: the database did not allow this update. Run sql/025_invoice_lines_update_policy.sql in the Supabase SQL editor, then confirm again.'
      )
      return
    }
    // Remember it for this product from this vendor, so the next invoice fills it in.
    const memo = await saveProductPack(supabase, header.restaurant_id, header.vendor, line.item_name, line.canonical_item_id, pack)
    setSaving(null)
    if (memo.error) {
      setPackError(`Saved this line, but not the memory: ${memo.error}`)
    }
    setMemory((m) => new Map(m).set(packKey(header.vendor, line.item_name), pack))
    setLines((ls) =>
      ls.map((l) =>
        l.id === line.id
          ? { ...l, pack_count: pack.packs, pack_size: pack.size, pack_unit: pack.unit, fixed_qty: fixed.qty, fixed_unit: fixed.unit }
          : l
      )
    )
    setDrafts((p) => {
      const next = { ...p }
      delete next[line.id]
      return next
    })
  }

  // Permanent delete via the delete_invoice RPC (sql/015).
  async function handleDelete() {
    if (!header) return
    if (!window.confirm('Delete this invoice permanently? Its line items leave your books and totals recompute without it. This cannot be undone.')) return
    setDeleting(true)
    setDeleteNotice('')
    const { error } = await supabase.rpc('delete_invoice', {
      p_restaurant_id: header.restaurant_id,
      p_header_id: id,
    })
    if (error) {
      setDeleting(false)
      setDeleteNotice(
        error.message.includes('delete_invoice')
          ? 'Delete needs one database step first: run sql/015_delete_invoice.sql in the Supabase SQL editor, then try again.'
          : error.message
      )
      return
    }
    router.push('/dashboard/invoices')
  }

  const regular = useMemo(() => lines.filter((l) => (l.total || 0) >= 0), [lines])
  const credits = useMemo(() => lines.filter((l) => (l.total || 0) < 0), [lines])
  const creditTotal = credits.reduce((s, l) => s + (l.total || 0), 0)

  // Left panel: every item on this invoice, in its fixed unit.
  const summary = useMemo(() => {
    const byKey = new Map<string, { name: string; qty: number; unit: FixedUnit }>()
    const needs: string[] = []
    for (const l of regular) {
      const r = resolve(l)
      const name = l.display_name || l.item_name
      const fixed = r.pack ? fixedTotal(lineUnits(l), r.pack) : null
      if (!fixed) {
        needs.push(name)
        continue
      }
      const key = `${name}|${fixed.unit}`
      const cur = byKey.get(key) ?? { name, qty: 0, unit: fixed.unit }
      cur.qty += fixed.qty
      byKey.set(key, cur)
    }
    return { rows: [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name)), needs }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resolve reads memory and header
  }, [regular, memory, header])

  if (loading) return <div className="p-8 text-ink-muted">Loading...</div>
  if (!header) return <div className="p-8 text-ink-muted">Invoice not found.</div>

  // A plain render function, not a component: a component defined here would
  // remount on every keystroke and drop focus from the input.
  function packEditor(line: Line) {
    const r = resolve(line)
    const d = draftFor(line, r)
    const fixed = fixedTotal(lineUnits(line), { packs: Number(d.packs) || 0, size: Number(d.size) || 0, unit: d.unit })
    const isSaved = r.source === 'saved' || r.source === 'remembered'
    const changed = drafts[line.id] !== undefined
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          aria-label="packs per purchased unit"
          inputMode="decimal"
          className="w-14 rounded-md border border-ink/15 bg-cream-surface px-2 py-1 text-right font-mono text-[13px] text-ink"
          value={d.packs}
          placeholder="#"
          onChange={(e) => setDrafts((p) => ({ ...p, [line.id]: { ...d, packs: e.target.value } }))}
        />
        <span className="text-ink-muted">×</span>
        <input
          aria-label="size of one pack"
          inputMode="decimal"
          className="w-16 rounded-md border border-ink/15 bg-cream-surface px-2 py-1 text-right font-mono text-[13px] text-ink"
          value={d.size}
          placeholder="size"
          onChange={(e) => setDrafts((p) => ({ ...p, [line.id]: { ...d, size: e.target.value } }))}
        />
        <select
          aria-label="pack unit"
          className="rounded-md border border-ink/15 bg-cream-surface px-1 py-1 text-[12px] text-ink"
          value={d.unit}
          onChange={(e) => setDrafts((p) => ({ ...p, [line.id]: { ...d, unit: e.target.value as PackUnit } }))}
        >
          {PACK_UNITS.map((u) => (
            <option key={u} value={u}>{u === 'each' ? 'ct' : u}</option>
          ))}
        </select>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${SOURCE_STYLE[r.source]}`}>
          {SOURCE_LABEL[r.source]}
        </span>
        {(changed || !isSaved) && (
          <button
            type="button"
            onClick={() => confirmLine(line)}
            disabled={saving === line.id}
            className="rounded-md bg-pop px-2.5 py-1 text-[12px] font-semibold text-white disabled:opacity-40"
          >
            {saving === line.id ? 'Saving…' : 'Confirm'}
          </button>
        )}
        {fixed && (
          <span className="ml-1 font-mono text-[12px] text-ink">
            = {fmtQty(fixed.qty)} {fixed.unit}
          </span>
        )}
      </div>
    )
  }

  return (
    <div className="p-4 sm:p-8 print:p-4">
      <div className="flex items-center justify-between mb-6 print:hidden">
        <button onClick={() => router.back()} className="flex items-center gap-2 text-ink-3 hover:text-ink text-sm transition">
          <ArrowLeft size={14} /> Back to Invoices
        </button>
        <div className="flex items-center gap-2">
          <button onClick={() => window.print()}
            className="flex items-center gap-2 px-4 py-2 border border-ink/[0.12] bg-cream-surface rounded-[9px] text-sm text-ink-3 hover:bg-cream-surface-alt transition">
            <Printer size={14} /> Print / PDF
          </button>
          <button onClick={handleDelete} disabled={deleting}
            className="flex items-center gap-2 px-4 py-2 bg-cream-surface border border-red-200 rounded-[9px] text-sm text-red-600 hover:bg-red-50 transition disabled:opacity-50">
            <Trash2 size={14} /> {deleting ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      </div>

      {deleteNotice && (
        <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 print:hidden">
          {deleteNotice}
        </div>
      )}
      {packError && (
        <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 print:hidden">
          {packError}
        </div>
      )}

      <div className="bg-cream-surface rounded-[14px] border border-ink/[0.08] p-6 mb-6 print:border-0 print:p-0 print:mb-4">
        <div className="flex justify-between items-start">
          <div>
            <h1 className="font-display text-[24px] font-extrabold tracking-[-0.5px] text-ink">Invoice #{header.invoice_number}</h1>
            <p className="text-ink-muted text-sm mt-1">{header.vendor} · {header.invoice_date}</p>
          </div>
          <div className="text-right">
            <div className="text-xs text-ink-muted uppercase tracking-wide">Invoice Total</div>
            <div className="text-3xl font-bold text-pop">${Number(header.total).toLocaleString('en-US', { minimumFractionDigits: 2 })}</div>
            {credits.length > 0 && (
              <div className="text-sm text-red-500 mt-0.5">
                Incl. {credits.length} credit{credits.length > 1 ? 's' : ''} (${creditTotal.toFixed(2)})
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-[300px_1fr] print:block">
        {/* LEFT: every item in fixed units */}
        <aside className="bg-cream-surface rounded-[14px] border border-ink/[0.08] p-5 h-fit md:sticky md:top-6 print:mb-4">
          <h2 className="font-semibold text-ink-2 text-sm mb-1">Items in fixed units</h2>
          <p className="text-[12px] text-ink-muted mb-3">Weight in lb, liquid in fl oz, counts in ct.</p>
          {summary.rows.length === 0 ? (
            <p className="text-[13px] text-ink-muted">Enter a pack on the right to see totals here.</p>
          ) : (
            <ul className="divide-y divide-ink/[0.06]">
              {summary.rows.map((r) => (
                <li key={`${r.name}|${r.unit}`} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="text-[13px] text-ink">{r.name}</span>
                  <span className="font-mono text-[13px] font-semibold text-ink whitespace-nowrap">
                    {fmtQty(r.qty)} {r.unit}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {summary.needs.length > 0 && (
            <div className="mt-4 rounded-md bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
              <span className="font-semibold">{summary.needs.length} need a pack:</span> {summary.needs.join(', ')}
            </div>
          )}
        </aside>

        {/* RIGHT: invoice lines */}
        <div className="bg-cream-surface rounded-[14px] border border-ink/[0.08] overflow-hidden print:border-0 min-w-0">
          {regular.length > 0 && (
            <>
              <div className="px-5 py-3 border-b border-ink/[0.08] bg-cream-surface-alt">
                <h2 className="font-semibold text-ink-2 text-sm">{regular.length} Line Items</h2>
              </div>
              <div className="hidden md:block print:block overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
                <table className="w-full text-sm">
                  <thead className="border-b">
                    <tr className="text-ink-muted text-xs uppercase tracking-wide">
                      <th className="text-left px-4 py-3">Item</th>
                      <th className="text-left px-4 py-3">Category</th>
                      <th className="text-right px-4 py-3">Qty</th>
                      <th className="text-left px-4 py-3">Pack (per purchased unit)</th>
                      <th className="text-right px-4 py-3">Unit Price</th>
                      <th className="text-right px-4 py-3">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {regular.map((line) => (
                      <tr key={line.id} className="border-b border-ink/[0.06] last:border-0 align-top hover:bg-cream-surface-alt print:hover:bg-white">
                        <td className="px-4 py-3 font-medium text-ink">{line.display_name || line.item_name}</td>
                        <td className="px-4 py-3">
                          <span className={`text-xs px-2 py-0.5 rounded-full ${CATEGORY_COLORS[line.category] || CATEGORY_COLORS.Other}`}>
                            {line.category || 'Other'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right text-ink-3">{qtyLabel(line)}</td>
                        <td className="px-4 py-3 print:hidden">{packEditor(line)}</td>
                        <td className="px-4 py-3 text-right font-mono text-ink-3">{line.unit_price ? `$${Number(line.unit_price).toFixed(2)}` : '—'}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-ink">${Number(line.total).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="divide-y md:hidden print:hidden">
                {regular.map((line) => (
                  <div key={line.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <span className="font-medium text-ink">{line.display_name || line.item_name}</span>
                      <span className="font-mono font-semibold text-ink">${Number(line.total).toFixed(2)}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                      <span className={`px-2 py-0.5 rounded-full ${CATEGORY_COLORS[line.category] || CATEGORY_COLORS.Other}`}>
                        {line.category || 'Other'}
                      </span>
                      <span>{qtyLabel(line)}</span>
                      {line.unit_price ? <span>@ ${Number(line.unit_price).toFixed(2)}</span> : null}
                    </div>
                    <div className="mt-2">{packEditor(line)}</div>
                  </div>
                ))}
              </div>
            </>
          )}

          {credits.length > 0 && (
            <>
              <div className="px-5 py-3 border-t border-b bg-red-50">
                <h2 className="font-semibold text-red-700 text-sm">{credits.length} Credit{credits.length > 1 ? 's' : ''} / Return{credits.length > 1 ? 's' : ''}</h2>
              </div>
              <div className="hidden md:block print:block overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
                <table className="w-full text-sm">
                  <thead className="border-b bg-red-50">
                    <tr className="text-red-400 text-xs uppercase tracking-wide">
                      <th className="text-left px-5 py-3">Item</th>
                      <th className="text-left px-5 py-3">Category</th>
                      <th className="text-right px-5 py-3">Qty</th>
                      <th className="text-right px-5 py-3">Unit Price</th>
                      <th className="text-right px-5 py-3">Credit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {credits.map((line) => (
                      <tr key={line.id} className="border-b last:border-0 bg-red-50/50">
                        <td className="px-5 py-3 font-medium text-red-800">{line.display_name || line.item_name}</td>
                        <td className="px-5 py-3">
                          <span className={`text-xs px-2 py-0.5 rounded-full ${CATEGORY_COLORS[line.category] || CATEGORY_COLORS.Other}`}>
                            {line.category || 'Other'}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right text-red-600">{qtyLabel(line)}</td>
                        <td className="px-5 py-3 text-right text-red-600">{line.unit_price ? `$${Number(line.unit_price).toFixed(2)}` : '—'}</td>
                        <td className="px-5 py-3 text-right font-semibold text-red-600">${Number(line.total).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="divide-y md:hidden print:hidden">
                {credits.map((line) => (
                  <div key={line.id} className="bg-red-50/50 px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <span className="font-medium text-red-800">{line.display_name || line.item_name}</span>
                      <span className="font-semibold text-red-600">${Number(line.total).toFixed(2)}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-red-600">
                      <span className={`px-2 py-0.5 rounded-full ${CATEGORY_COLORS[line.category] || CATEGORY_COLORS.Other}`}>
                        {line.category || 'Other'}
                      </span>
                      <span>{qtyLabel(line)}</span>
                      {line.unit_price ? <span>@ ${Number(line.unit_price).toFixed(2)}</span> : null}
                    </div>
                  </div>
                ))}
              </div>
              <div className="px-5 py-3 border-t bg-red-50 text-right text-sm font-semibold text-red-700">
                Total Credits: ${creditTotal.toFixed(2)}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
