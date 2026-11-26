import { createHmac } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { verifyFirebaseRequest } from '@/lib/server/firebaseToken';
import { consumeRateLimit } from '@/lib/server/rateLimit';
import { getClientIp, hasTrustedOrigin } from '@/lib/server/requestSecurity';
import { getSupabaseAdmin } from '@/lib/server/supabaseAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ orderId: z.string().min(1).max(150) });

function paytrConfig() {
  const merchantId = process.env.PAYTR_MERCHANT_ID;
  const merchantKey = process.env.PAYTR_MERCHANT_KEY;
  const merchantSalt = process.env.PAYTR_MERCHANT_SALT;
  if (!merchantId || !merchantKey || !merchantSalt) throw new Error('PayTR yapılandırılmamış.');
  return { merchantId, merchantKey, merchantSalt };
}

export async function POST(request: NextRequest) {
  try {
    if (!hasTrustedOrigin(request)) return NextResponse.json({ error: 'Geçersiz istek kaynağı.' }, { status: 403 });
    const identity = await verifyFirebaseRequest(request);
    if (!identity) return NextResponse.json({ error: 'Oturum gerekli.' }, { status: 401 });
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: 'Sipariş numarası geçersiz.' }, { status: 400 });

    const allowed = await consumeRateLimit({
      action: 'paytr-token', identifier: `${identity.uid}:${getClientIp(request)}`, limit: 10, windowSeconds: 600,
    });
    if (!allowed) return NextResponse.json({ error: 'Çok fazla ödeme denemesi.' }, { status: 429 });

    const supabase = getSupabaseAdmin();
    const { data: order, error } = await supabase.from('orders')
      .select('id,order_number,user_id,customer_name,customer_email,customer_phone,items,final_amount,payment_amount_cents,payment_method,payment_status,address')
      .eq('id', parsed.data.orderId).eq('user_id', identity.uid).maybeSingle();
    if (error || !order) return NextResponse.json({ error: 'Sipariş bulunamadı.' }, { status: 404 });
    if (order.payment_method !== 'online_card') return NextResponse.json({ error: 'Bu sipariş çevrim içi ödeme değil.' }, { status: 400 });
    if (order.payment_status === 'paid') return NextResponse.json({ error: 'Sipariş zaten ödendi.' }, { status: 409 });

    const { merchantId, merchantKey, merchantSalt } = paytrConfig();
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin).replace(/\/$/, '');
    const amount = Number(order.payment_amount_cents || Math.round(Number(order.final_amount) * 100));
    if (!Number.isInteger(amount) || amount < 100) return NextResponse.json({ error: 'Ödeme tutarı geçersiz.' }, { status: 400 });
    const items = Array.isArray(order.items) ? order.items : [];
    const basket = items.map((item: Record<string, unknown>) => [
      String(item.productName || 'Ürün').slice(0, 100),
      Number(item.price || 0).toFixed(2),
      Math.max(1, Number(item.quantity || 1)),
    ]);
    const userBasket = Buffer.from(JSON.stringify(basket), 'utf8').toString('base64');
    const userIp = getClientIp(request).replace(/[^0-9a-fA-F:.]/g, '') || '127.0.0.1';
    const email = identity.email || order.customer_email || `musteri+${identity.uid.slice(0, 20)}@caglabufe.shop`;
    const noInstallment = '0';
    const maxInstallment = '0';
    const currency = 'TL';
    const testMode = process.env.PAYTR_TEST_MODE === '1' ? '1' : '0';
    const hashString = merchantId + userIp + order.id + email + amount + userBasket + noInstallment + maxInstallment + currency + testMode;
    const paytrToken = createHmac('sha256', merchantKey).update(hashString + merchantSalt).digest('base64');

    const form = new URLSearchParams({
      merchant_id: merchantId,
      user_ip: userIp,
      merchant_oid: order.id,
      email,
      payment_amount: String(amount),
      paytr_token: paytrToken,
      user_basket: userBasket,
      debug_on: process.env.PAYTR_DEBUG === '1' ? '1' : '0',
      no_installment: noInstallment,
      max_installment: maxInstallment,
      user_name: String(order.customer_name || 'Müşteri').slice(0, 60),
      user_address: JSON.stringify(order.address || {}).slice(0, 400),
      user_phone: String(order.customer_phone || '').slice(0, 20),
      merchant_ok_url: `${siteUrl}/payment/success?order=${encodeURIComponent(order.id)}`,
      merchant_fail_url: `${siteUrl}/payment/failure?order=${encodeURIComponent(order.id)}`,
      timeout_limit: '30',
      currency,
      test_mode: testMode,
      lang: 'tr',
    });
    const response = await fetch('https://www.paytr.com/odeme/api/get-token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString(), cache: 'no-store',
    });
    const result = await response.json() as { status?: string; token?: string; reason?: string };
    if (!response.ok || result.status !== 'success' || !result.token) {
      console.error('[paytr-token]', result.reason || response.statusText);
      return NextResponse.json({ error: 'Ödeme ekranı şu anda açılamadı.' }, { status: 502 });
    }
    await supabase.from('orders').update({ payment_status: 'pending', payment_provider: 'paytr', provider_reference: order.id }).eq('id', order.id);
    return NextResponse.json({ iframeUrl: `https://www.paytr.com/odeme/guvenli/${result.token}` }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[paytr-token]', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Ödeme servisi yapılandırılamadı.' }, { status: 503 });
  }
}
