import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { getSupabaseAdmin } from '@/lib/server/supabaseAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function ok() {
  return new NextResponse('OK', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

export async function POST(request: Request) {
  try {
    const key = process.env.PAYTR_MERCHANT_KEY;
    const salt = process.env.PAYTR_MERCHANT_SALT;
    if (!key || !salt) return new NextResponse('PAYTR config missing', { status: 503 });
    const form = await request.formData();
    const orderId = String(form.get('merchant_oid') || '');
    const status = String(form.get('status') || '');
    const totalAmount = String(form.get('total_amount') || '');
    const receivedHash = String(form.get('hash') || '');
    if (!orderId || !totalAmount || !receivedHash) return new NextResponse('Bad request', { status: 400 });
    const expected = createHmac('sha256', key).update(orderId + salt + status + totalAmount).digest('base64');
    const a = Buffer.from(expected);
    const b = Buffer.from(receivedHash);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return new NextResponse('PAYTR notification failed: bad hash', { status: 400 });

    const supabase = getSupabaseAdmin();
    const { data: order } = await supabase.from('orders').select('payment_status,payment_amount_cents').eq('id', orderId).maybeSingle();
    if (!order || order.payment_status === 'paid') return ok();
    if (Number(order.payment_amount_cents) !== Number(totalAmount)) return new NextResponse('PAYTR notification failed: amount', { status: 400 });
    await supabase.from('orders').update({
      payment_status: status === 'success' ? 'paid' : 'failed',
      payment_provider: 'paytr',
      provider_reference: String(form.get('payment_type') || orderId).slice(0, 120),
      ...(status === 'success' ? {} : { status: 'cancelled' }),
    }).eq('id', orderId);
    return ok();
  } catch (error) {
    console.error('[paytr-callback]', error instanceof Error ? error.message : error);
    return new NextResponse('Temporary error', { status: 500 });
  }
}
