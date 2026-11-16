import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'

/*
 * Server-side access checks for API routes.
 *
 * Routes that use the service key skip row-level security, so they
 * must check the caller themselves: a signed-in user (Supabase access
 * token in "Authorization: Bearer …", sent by lib/auth-fetch.ts) who
 * is a member of the restaurant the request is about — optionally with
 * one of a set of roles (owner/admin for billing and connections).
 */

export const MANAGE_ROLES = ['owner', 'admin'] as const

type Ok<T> = { ok: true } & T
type Fail = { ok: false; res: NextResponse }

function fail(status: number, error: string): Fail {
  return { ok: false, res: NextResponse.json({ error }, { status }) }
}

/** Service-role client, or null when the server isn't configured. */
export function serviceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_KEY
  return url && key ? createClient(url, key) : null
}

/** The signed-in user behind the request's bearer token. */
export async function requireUser(req: NextRequest): Promise<Ok<{ user: User }> | Fail> {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim()
  if (!token) return fail(401, 'Sign in required')
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) return fail(500, 'Server auth is not configured')
  const anon = createClient(url, anonKey, { auth: { persistSession: false } })
  const { data, error } = await anon.auth.getUser(token)
  if (error || !data?.user) return fail(401, 'Sign in required')
  return { ok: true, user: data.user }
}

/**
 * A signed-in member of `restaurantId` (with one of `roles`, when
 * given). Returns the user, their role and a service-role client.
 */
export async function requireMember(
  req: NextRequest,
  restaurantId: string | null | undefined,
  roles?: readonly string[]
): Promise<Ok<{ user: User; role: string; sb: SupabaseClient }> | Fail> {
  if (!restaurantId) return fail(400, 'restaurant_id required')
  const auth = await requireUser(req)
  if (!auth.ok) return auth
  const sb = serviceClient()
  if (!sb) return fail(500, 'Server is not configured')
  const { data: membership } = await sb
    .from('user_restaurants')
    .select('role')
    .eq('user_id', auth.user.id)
    .eq('restaurant_id', restaurantId)
    .maybeSingle()
  if (!membership) return fail(403, 'Not a member of this restaurant')
  const role = String(membership.role ?? '')
  if (roles && !roles.includes(role)) {
    return fail(403, 'Only the restaurant owner or an admin can do this')
  }
  return { ok: true, user: auth.user, role, sb }
}
