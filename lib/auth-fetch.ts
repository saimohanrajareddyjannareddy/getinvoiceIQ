'use client'

import { supabase } from './supabase'

/**
 * fetch() for our own API routes, with the signed-in user's access
 * token attached. Server routes check it with lib/api-auth.ts.
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  return fetch(input, { ...init, headers })
}
