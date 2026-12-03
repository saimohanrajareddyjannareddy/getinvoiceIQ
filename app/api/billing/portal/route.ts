import { NextRequest, NextResponse } from 'next/server'
import { MANAGE_ROLES, requireMember } from '@/lib/api-auth'
import { getStripe, stripeConfigured } from '@/lib/stripe'

/*
 * Creates a Stripe Billing Portal session so the restaurant can
 * update its card, see invoices, or cancel — all on Stripe's pages,
 * nothing payment-related is built here. Returns the portal URL.
 */
export async function POST(req: NextRequest) {
  if (!stripeConfigured()) {
    return NextResponse.json({ error: 'Billing is not configured yet' }, { status: 503 })
  }
  if (!process.env.SUPABASE_SERVICE_KEY) {
    return NextResponse.json({ error: 'Server billing is not configured' }, { status: 500 })
  }
  const { restaurant_id } = await req.json()
  // The portal can change the card and cancel: owner/admin only.
  const access = await requireMember(req, restaurant_id, MANAGE_ROLES)
  if (!access.ok) return access.res
  const sb = access.sb
  const { data: restaurant } = await sb
    .from('restaurants')
    .select('stripe_customer_id')
    .eq('id', restaurant_id)
    .single()
  if (!restaurant?.stripe_customer_id) {
    return NextResponse.json(
      { error: 'No billing account yet — subscribe first' },
      { status: 400 }
    )
  }

  const stripe = getStripe()
  try {
    const session = await stripe.billingPortal.sessions.create({
      customer: restaurant.stripe_customer_id,
      return_url: `${req.nextUrl.origin}/dashboard/settings`,
    })
    return NextResponse.json({ url: session.url })
  } catch (e: any) {
    return NextResponse.json(
      { error: `Stripe error: ${e?.message ?? 'unknown'}` },
      { status: 502 }
    )
  }
}
