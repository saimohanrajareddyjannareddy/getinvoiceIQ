import { randomBytes } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { GMAIL_SCOPES, googleConfigured } from '@/lib/gmail'
import { MANAGE_ROLES, requireMember } from '@/lib/api-auth'

/*
 * Start of the "connect your email" flow. Returns the URL of
 * Google's consent screen (gmail.readonly, offline access so we get
 * a refresh token for scheduled scans). State + target restaurant
 * ride in an httpOnly cookie, verified in the callback.
 */
export async function POST(req: NextRequest) {
  const { restaurant_id: restaurantId } = (await req.json().catch(() => ({}))) as {
    restaurant_id?: string
  }
  // Connecting a mailbox to a restaurant: its owner/admin only. (This
  // used to be a plain link anyone could open with any restaurant id.)
  const access = await requireMember(req, restaurantId, MANAGE_ROLES)
  if (!access.ok) return access.res
  if (!googleConfigured()) {
    return NextResponse.json({ error: 'Email connection is not configured on the server' }, { status: 503 })
  }
  const origin = req.nextUrl.origin

  const state = randomBytes(16).toString('hex')
  const redirectUri = `${origin}/api/email/callback`
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  authUrl.searchParams.set('client_id', process.env.GOOGLE_CLIENT_ID!)
  authUrl.searchParams.set('redirect_uri', redirectUri)
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('scope', GMAIL_SCOPES.join(' '))
  authUrl.searchParams.set('access_type', 'offline')
  authUrl.searchParams.set('prompt', 'consent')
  authUrl.searchParams.set('state', state)

  // The browser then navigates to `url`; the callback checks this
  // cookie's state, which only this signed-in browser holds.
  const res = NextResponse.json({ url: authUrl.toString() })
  res.cookies.set('mailbox_oauth_state', `${state}:${restaurantId}`, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/api/email',
    maxAge: 600,
  })
  return res
}
