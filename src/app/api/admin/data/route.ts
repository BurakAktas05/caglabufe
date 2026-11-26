import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { isAdminAuthenticated } from '@/lib/server/adminSession';
import { getSupabaseAdmin } from '@/lib/server/supabaseAdmin';
import { hasTrustedOrigin, sanitizePlainText } from '@/lib/server/requestSecurity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ReadResource = z.enum([
  'orders',
  'products',
  'profiles',
  'banned_users',
  'system_settings',
  'campaigns',
  'delivery_zones',
  'dormitories',
]);

const Mutation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('order_status'), id: z.string().min(1).max(100), status: z.enum(['pending', 'preparing', 'on_the_way', 'delivered', 'cancelled']) }),
  z.object({ action: z.literal('product_upsert'), data: z.record(z.string(), z.unknown()) }),
  z.object({ action: z.literal('product_delete'), id: z.string().min(1).max(100) }),
  z.object({ action: z.literal('settings_save'), data: z.record(z.string(), z.unknown()) }),
  z.object({ action: z.literal('campaign_upsert'), data: z.record(z.string(), z.unknown()) }),
  z.object({ action: z.literal('campaign_delete'), id: z.string().min(1).max(100) }),
  z.object({ action: z.literal('ban'), phone: z.string().min(10).max(20), name: z.string().max(100), reason: z.string().min(1).max(500) }),
  z.object({ action: z.literal('unban'), phone: z.string().min(10).max(20) }),
]);

const transitions: Record<string, string[]> = {
  pending: ['preparing', 'on_the_way', 'delivered', 'cancelled'],
  preparing: ['on_the_way', 'delivered', 'cancelled'],
  on_the_way: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

function unauthorized() {
  return NextResponse.json({ error: 'Yetkisiz erişim.' }, { status: 401 });
}

export async function GET(request: NextRequest) {
  if (!(await isAdminAuthenticated())) return unauthorized();
  const parsed = ReadResource.safeParse(request.nextUrl.searchParams.get('resource'));
  if (!parsed.success) return NextResponse.json({ error: 'Geçersiz kaynak.' }, { status: 400 });

  const supabase = getSupabaseAdmin();
  let query = supabase.from(parsed.data).select('*');
  if (parsed.data === 'orders') query = query.order('created_at', { ascending: false }).limit(500);
  if (parsed.data === 'products') query = query.order('name', { ascending: true }).limit(2000);
  if (parsed.data === 'profiles') query = query.order('created_at', { ascending: false }).limit(500);
  if (parsed.data === 'banned_users') query = query.order('banned_at', { ascending: false }).limit(500);
  if (parsed.data === 'campaigns') query = query.order('created_at', { ascending: false }).limit(500);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  if (!(await isAdminAuthenticated())) return unauthorized();
  if (!hasTrustedOrigin(request)) {
    return NextResponse.json({ error: 'Geçersiz istek kaynağı.' }, { status: 403 });
  }
  if (Number(request.headers.get('content-length') || 0) > 256_000) {
    return NextResponse.json({ error: 'İstek çok büyük.' }, { status: 413 });
  }

  const parsed = Mutation.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: 'Geçersiz yönetim isteği.' }, { status: 400 });
  const supabase = getSupabaseAdmin();
  const input = parsed.data;

  if (input.action === 'order_status') {
    const { data: current, error: readError } = await supabase.from('orders').select('status').eq('id', input.id).single();
    if (readError || !current) return NextResponse.json({ error: 'Sipariş bulunamadı.' }, { status: 404 });
    if (!transitions[current.status]?.includes(input.status)) {
      return NextResponse.json({ error: `Geçersiz durum geçişi: ${current.status} → ${input.status}` }, { status: 409 });
    }
    const { data, error } = await supabase.from('orders').update({ status: input.status }).eq('id', input.id).select().single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ data });
  }

  if (input.action === 'product_upsert') {
    const source = input.data;
    const row = {
      id: sanitizePlainText(source.id, 100),
      name: sanitizePlainText(source.name, 200),
      category: sanitizePlainText(source.category, 80),
      price: Number(source.price),
      discount_price: source.discount_price == null ? null : Number(source.discount_price),
      image_url: sanitizePlainText(source.image_url, 2000),
      description: sanitizePlainText(source.description, 2000),
      unit: sanitizePlainText(source.unit, 50) || 'Adet',
      barcode: sanitizePlainText(source.barcode, 100) || null,
      is_available: Boolean(source.is_available),
      is_kitchen_item: Boolean(source.is_kitchen_item),
      prep_time_minutes: Math.max(0, Math.min(180, Number(source.prep_time_minutes) || 0)),
      options: source.options ?? [],
      search_keywords: Array.isArray(source.search_keywords) ? source.search_keywords.slice(0, 100) : [],
    };
    if (!row.id || !row.name || !row.category || !row.image_url || !Number.isFinite(row.price) || row.price < 0) {
      return NextResponse.json({ error: 'Ürün alanları geçersiz.' }, { status: 400 });
    }
    const { data, error } = await supabase.from('products').upsert(row).select().single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ data });
  }

  if (input.action === 'product_delete') {
    const { error } = await supabase.from('products').delete().eq('id', input.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  }

  if (input.action === 'settings_save') {
    const settings = { ...input.data };
    delete settings.adminPassword;
    delete settings.netgsmApiKey;
    delete settings.netgsmUsercode;
    delete settings.netgsmPassword;
    const { data, error } = await supabase
      .from('system_settings')
      .upsert({ id: 'current', settings, updated_at: new Date().toISOString() })
      .select('settings')
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ data });
  }

  if (input.action === 'campaign_upsert') {
    const { data, error } = await supabase.from('campaigns').upsert(input.data).select().single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ data });
  }

  if (input.action === 'campaign_delete') {
    const { error } = await supabase.from('campaigns').delete().eq('id', input.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  }

  if (input.action === 'ban') {
    const phone = input.phone.replace(/\D/g, '').slice(-10);
    const row = {
      id: `ban_${phone}`,
      phone,
      name: sanitizePlainText(input.name, 100) || 'Müşteri',
      reason: sanitizePlainText(input.reason, 500),
      banned_at: new Date().toISOString(),
    };
    const { data, error } = await supabase.from('banned_users').upsert(row, { onConflict: 'phone' }).select().single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    await supabase.from('profiles').update({ is_banned: true, ban_reason: row.reason, banned_at: row.banned_at }).eq('phone', phone);
    return NextResponse.json({ data });
  }

  const phone = input.phone.replace(/\D/g, '').slice(-10);
  const { error } = await supabase.from('banned_users').delete().eq('phone', phone);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await supabase.from('profiles').update({ is_banned: false, ban_reason: null, banned_at: null }).eq('phone', phone);
  return NextResponse.json({ success: true });
}
