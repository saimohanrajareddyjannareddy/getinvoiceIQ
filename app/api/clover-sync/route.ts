import { NextRequest, NextResponse } from 'next/server'
import { requireMember } from '@/lib/api-auth'
import { CloverSyncError, syncRestaurantClover } from '@/lib/clover-sync'


/**
 * Manual sync (Settings → Sync now). The work lives in
 * lib/clover-sync.ts, shared with the daily cron
 * (app/api/clover/sync-all) so the two paths can't drift.
 */
export async function POST(req: NextRequest) {
  const { restaurant_id } = await req.json()
  const access = await requireMember(req, restaurant_id)
  if (!access.ok) return access.res
  try {
    const r = await syncRestaurantClover(access.sb, restaurant_id)
    return NextResponse.json({
      count: r.count,
      daily_days: r.dailyDays,
      breakdown_rows: r.breakdownRows,
      breakdown_error: r.breakdownError,
      expand_used: r.expandUsed,
      fields_missing: r.fieldsMissing,
      auth_source: r.authSource,
    })
  } catch (e) {
    if (e instanceof CloverSyncError) {
      return NextResponse.json({ error: e.message }, { status: e.status })
    }
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
