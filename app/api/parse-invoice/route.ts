import { NextRequest, NextResponse } from 'next/server'
import { parseInvoiceBytes } from '@/lib/parse-invoice'
import { requireUser } from '@/lib/api-auth'

// Every call costs an AI request, so: signed-in users only, and only
// invoice-sized PDFs, photos or text files.
const MAX_BYTES = 20 * 1024 * 1024

function allowedType(mime: string): boolean {
  return mime === 'application/pdf' || mime.startsWith('image/') || mime.startsWith('text/') || mime === ''
}

/* Thin wrapper over lib/parse-invoice (shared with the email scanner). */
export async function POST(req: NextRequest) {
  const auth = await requireUser(req)
  if (!auth.ok) return auth.res

  const formData = await req.formData()
  const file = formData.get('file') as File | null
  if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 })
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: 'File is too large (20 MB max)' }, { status: 413 })
  }
  if (!allowedType(file.type)) {
    return NextResponse.json({ error: 'Upload a PDF, a photo or a text file' }, { status: 415 })
  }

  try {
    const bytes = Buffer.from(await file.arrayBuffer())
    const parsed = await parseInvoiceBytes(bytes, file.type || 'application/octet-stream')
    return NextResponse.json(parsed)
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Parse failed' },
      { status: 500 }
    )
  }
}
