import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { consumeRateLimit } from '@/lib/server/rateLimit';
import { getClientIp, hasTrustedOrigin, hashIdentifier, sanitizePlainText } from '@/lib/server/requestSecurity';
import { getSupabaseAdmin } from '@/lib/server/supabaseAdmin';

const Schema = z.object({
  requestType: z.enum(['access', 'correction', 'deletion', 'objection', 'information']),
  contactEmail: z.string().email().max(200).optional().or(z.literal('')),
  contactPhone: z.string().max(20).optional().or(z.literal('')),
  details: z.string().min(10).max(2000),
});

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return NextResponse.json({ error: 'Geçersiz istek kaynağı.' }, { status: 403 });
  const ip = getClientIp(request);
  if (!await consumeRateLimit({ action: 'privacy-request', identifier: ip, limit: 3, windowSeconds: 3600 })) {
    return NextResponse.json({ error: 'Çok fazla başvuru gönderildi. Daha sonra tekrar deneyin.' }, { status: 429 });
  }
  const parsed = Schema.safeParse(await request.json());
  if (!parsed.success || (!parsed.data.contactEmail && !parsed.data.contactPhone)) {
    return NextResponse.json({ error: 'Geçerli bir e-posta veya telefon ve başvuru ayrıntısı zorunludur.' }, { status: 400 });
  }
  const { data, error } = await getSupabaseAdmin().from('privacy_requests').insert({
    request_type: parsed.data.requestType,
    contact_email: parsed.data.contactEmail || null,
    contact_phone: sanitizePlainText(parsed.data.contactPhone, 20) || null,
    details: sanitizePlainText(parsed.data.details, 2000),
    requester_ip_hash: hashIdentifier(ip),
  }).select('id,created_at').single();
  if (error || !data) return NextResponse.json({ error: 'Başvuru kaydedilemedi.' }, { status: 500 });
  return NextResponse.json({ success: true, reference: data.id, createdAt: data.created_at }, { status: 201 });
}
