import { NextRequest, NextResponse } from 'next/server'
import { requireMember } from '@/lib/api-auth'
import { stripeConfigured } from '@/lib/stripe'

/*
 * Billing state for one restaurant, for the Settings billing card:
 * whether billing is switched on server-side, and whether this
 * restaurant already has a Stripe customer/subscription (the local
 * subscription_status alone can't distinguish "trialing with a real
 * subscription" from the default 'trialing' every new row gets).
 */
export async function GET(req: NextRequest) {
  const restaurantId = req.nextUrl.searchParams.get('restaurant_id')
  let hasSubscription = false
  if (restaurantId) {
    const access = await requireMember(req, restaurantId)
    if (!access.ok) return access.res
    const { data } = await access.sb
      .from('restaurants')
      .select('stripe_subscription_id')
      .eq('id', restaurantId)
      .single()
    hasSubscription = !!data?.stripe_subscription_id
  }
  return NextResponse.json({
    configured: stripeConfigured(),
    has_subscription: hasSubscription,
  })
}
