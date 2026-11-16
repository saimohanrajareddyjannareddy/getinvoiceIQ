import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { cloverOauthConfigured, cloverOauthHost } from '@/lib/clover-oauth'
import { MANAGE_ROLES, requireMember } from '@/lib/api-auth'

/*
 * Starts the Clover OAuth flow: remembers which restaurant is
 * connecting (state nonce + restaurant id in an httpOnly cookie),
 * then returns Clover's authorize URL for the browser to open. Clover sends
 * them back to /api/clover/callback with a code.
 */
export async function POST(req: NextRequest) {
  const { restaurant_id: restaurantId } = (await req.json().catch(() => ({}))) as {
    restaurant_id?: string
  }
  // Connecting a POS to a restaurant: its owner/admin only. (This used
  // to be a plain link anyone could open with any restaurant id.)
  const access = await requireMember(req, restaurantId, MANAGE_ROLES)
  if (!access.ok) return access.res
  if (!cloverOauthConfigured()) {
    return NextResponse.json({ error: 'Clover connection is not configured on the server' }, { status: 503 })
  }

  const state = randomUUID()
  const authorize = new URL('/oauth/authorize', cloverOauthHost())
  authorize.searchParams.set('client_id', process.env.CLOVER_APP_ID!)
  authorize.searchParams.set(
    'redirect_uri',
    new URL('/api/clover/callback', req.url).toString()
  )
  authorize.searchParams.set('response_type', 'code')
  authorize.searchParams.set('state', state)

  // The browser then navigates to `url`; the callback checks this
  // cookie's state, which only this signed-in browser holds.
  const res = NextResponse.json({ url: authorize.toString() })
  res.cookies.set('clover_oauth_state', `${state}.${restaurantId}`, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/api/clover',
    maxAge: 600,
    secure: req.nextUrl.protocol === 'https:',
  })
  return res
}
