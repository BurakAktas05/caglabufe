import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { verifyFirebaseRequest } from '@/lib/server/firebaseToken';
import { consumeRateLimit } from '@/lib/server/rateLimit';
import { getClientIp, hasTrustedOrigin, hashIdentifier, sanitizePlainText } from '@/lib/server/requestSecurity';
import { getSupabaseAdmin } from '@/lib/server/supabaseAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ItemSchema = z.object({
  productId: z.string().min(1).max(100),
  quantity: z.coerce.number().int().min(1).max(25),
  selectedOptions: z.record(z.string(), z.string().max(100)).optional(),
});

const AddressSchema = z.object({
  id: z.string().max(100).optional(),
  type: z.enum(['dormitory', 'home', 'work']),
  title: z.string().min(1).max(100),
  district: z.string().min(1).max(100),
  dormName: z.string().max(150).optional(),
  blockNumber: z.string().max(50).optional(),
  roomNumber: z.string().max(50).optional(),
  streetName: z.string().max(150).optional(),
  buildingNumber: z.string().max(30).optional(),
  floorNumber: z.string().max(30).optional(),
  apartmentNumber: z.string().max(30).optional(),
  fullAddress: z.string().max(500).optional(),
  assignedZoneId: z.string().max(100).optional(),
  deliveryPresetNote: z.string().max(300).optional(),
  courierNote: z.string().max(300).optional(),
}).passthrough();

const OrderSchema = z.object({
  customerName: z.string().min(2).max(100),
  customerPhone: z.string().min(10).max(20),
  items: z.array(ItemSchema).min(1).max(60),
  address: AddressSchema,
  paymentMethod: z.enum(['cash_at_door', 'card_at_door', 'online_card']),
  orderNote: z.string().max(500).optional(),
  appliedCampaignId: z.string().max(100).optional(),
  legal: z.object({
    termsAccepted: z.literal(true),
    privacyNoticeRead: z.literal(true),
    distanceSalesAccepted: z.literal(true),
  }),
});

type CatalogRow = {
  id: string;
  name: string;
  price: number | string;
  discount_price: number | string | null;
  is_available: boolean;
  is_kitchen_item: boolean;
};

function normalizePhone(value: string): string {
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('90') && digits.length === 12) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  return digits;
}

function money(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export async function POST(request: NextRequest) {
  try {
    if (!hasTrustedOrigin(request)) {
      return NextResponse.json({ error: 'Geçersiz istek kaynağı.' }, { status: 403 });
    }
    if (Number(request.headers.get('content-length') || 0) > 80_000) {
      return NextResponse.json({ error: 'İstek çok büyük.' }, { status: 413 });
    }

    const identity = await verifyFirebaseRequest(request);
    if (!identity) {
      return NextResponse.json({ error: 'Sipariş için doğrulanmış oturum gerekli.' }, { status: 401 });
    }

    const parsed = OrderSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Sipariş bilgileri eksik veya geçersiz.' }, { status: 400 });
    }
    const payload = parsed.data;
    const phone = normalizePhone(payload.customerPhone);
    if (phone.length < 10 || phone.length > 12) {
      return NextResponse.json({ error: 'Geçerli bir telefon numarası giriniz.' }, { status: 400 });
    }
    const tokenPhone = identity.phoneNumber ? normalizePhone(identity.phoneNumber) : null;
    if (tokenPhone && tokenPhone !== phone) {
      return NextResponse.json({ error: 'Telefon numarası doğrulanmış hesapla eşleşmiyor.' }, { status: 403 });
    }

    const ip = getClientIp(request);
    const allowed = await consumeRateLimit({
      action: 'create-order',
      identifier: `${identity.uid}:${ip}`,
      limit: 5,
      windowSeconds: 10 * 60,
    });
    if (!allowed) {
      return NextResponse.json({ error: 'Çok sık sipariş denemesi yapıldı. Lütfen biraz bekleyin.' }, { status: 429 });
    }

    const supabase = getSupabaseAdmin();
    const [{ data: banned }, { data: profiles }] = await Promise.all([
      supabase.from('banned_users').select('id').eq('phone', phone).maybeSingle(),
      supabase.from('profiles').select('is_banned').or(`auth_user_id.eq.${identity.uid},phone.eq.${phone}`).limit(1),
    ]);
    if (banned || profiles?.some((profile) => profile.is_banned)) {
      return NextResponse.json({ error: 'Bu hesapla sipariş verilemez.' }, { status: 403 });
    }

    const productIds = [...new Set(payload.items.map((item) => item.productId))];
    if (productIds.some((id) => id.startsWith('bundle_'))) {
      return NextResponse.json({ error: 'Paket kampanyası doğrulanamadı; ürünleri tek tek ekleyin.' }, { status: 400 });
    }
    const { data: productData, error: productError } = await supabase
      .from('products')
      .select('id,name,price,discount_price,is_available,is_kitchen_item')
      .in('id', productIds);
    if (productError || !productData || productData.length !== productIds.length) {
      return NextResponse.json({ error: 'Sepette katalogda bulunmayan ürün var.' }, { status: 400 });
    }
    const catalog = new Map((productData as CatalogRow[]).map((row) => [row.id, row]));
    const normalizedItems = payload.items.map((item) => {
      const product = catalog.get(item.productId)!;
      if (!product.is_available) throw new Error(`Ürün stokta değil: ${product.name}`);
      return {
        productId: product.id,
        productName: sanitizePlainText(product.name, 200),
        price: money(Number(product.discount_price ?? product.price)),
        quantity: item.quantity,
        selectedOptions: item.selectedOptions,
        isKitchenItem: Boolean(product.is_kitchen_item),
      };
    });
    const subtotal = money(normalizedItems.reduce((sum, item) => sum + item.price * item.quantity, 0));

    let zoneId = payload.address.assignedZoneId;
    if (!zoneId && payload.address.dormName) {
      const { data: dorm } = await supabase.from('dormitories').select('zone_id')
        .eq('name', payload.address.dormName).eq('is_active', true).maybeSingle();
      zoneId = dorm?.zone_id || undefined;
    }
    const zoneQuery = supabase.from('delivery_zones').select('*').eq('is_active', true);
    const { data: zone } = zoneId
      ? await zoneQuery.eq('id', zoneId).maybeSingle()
      : await zoneQuery.order('hex_ring', { ascending: true }).limit(1).maybeSingle();
    if (!zone) return NextResponse.json({ error: 'Teslimat bölgesi doğrulanamadı.' }, { status: 400 });
    const minOrder = Number(zone.min_order_amount || 0);
    if (subtotal < minOrder) {
      return NextResponse.json({ error: `Bu bölge için minimum sipariş tutarı ${minOrder} TL.` }, { status: 400 });
    }
    let deliveryFee = subtotal >= Number(zone.free_delivery_threshold || Infinity) ? 0 : Number(zone.delivery_fee || 0);
    let discount = 0;
    let campaignId: string | null = null;

    if (payload.appliedCampaignId) {
      const now = new Date().toISOString();
      const { data: campaign } = await supabase.from('campaigns')
        .select('id,type,value,min_order_amount,max_discount,starts_at,ends_at,is_active')
        .eq('id', payload.appliedCampaignId).eq('is_active', true).maybeSingle();
      const inDate = campaign && (!campaign.starts_at || campaign.starts_at <= now) && (!campaign.ends_at || campaign.ends_at >= now);
      const meetsMinimum = campaign && subtotal >= Number(campaign.min_order_amount || 0);
      if (campaign && inDate && meetsMinimum) {
        if (campaign.type === 'percentage_discount') discount = subtotal * Number(campaign.value || 0) / 100;
        if (campaign.type === 'fixed_discount') discount = Number(campaign.value || 0);
        if (campaign.type === 'free_delivery') deliveryFee = 0;
        if (campaign.max_discount) discount = Math.min(discount, Number(campaign.max_discount));
        discount = Math.min(discount, subtotal);
        campaignId = campaign.id;
      }
    }

    const finalAmount = money(Math.max(0, subtotal + deliveryFee - discount));
    const orderId = `ord_${randomUUID()}`;
    const orderNumber = `CB-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`;
    const address = Object.fromEntries(Object.entries(payload.address).map(([key, value]) => [
      key, typeof value === 'string' ? sanitizePlainText(value, 500) : value,
    ]));
    const { data: order, error: orderError } = await supabase.from('orders').insert({
      id: orderId,
      order_number: orderNumber,
      user_id: identity.uid,
      customer_name: sanitizePlainText(payload.customerName, 100),
      customer_phone: phone,
      customer_email: identity.email || null,
      auth_provider: identity.provider || null,
      items: normalizedItems,
      total_amount: subtotal,
      delivery_fee: money(deliveryFee),
      final_amount: finalAmount,
      discount_amount: money(discount),
      applied_campaign_id: campaignId,
      address,
      payment_method: payload.paymentMethod,
      payment_status: payload.paymentMethod === 'online_card' ? 'pending' : 'unpaid',
      payment_amount_cents: Math.round(finalAmount * 100),
      order_note: sanitizePlainText(payload.orderNote, 500),
      status: 'pending',
      estimated_delivery_minutes: Number(zone.estimated_minutes || 25),
      terms_version: '2026-11-26',
      privacy_version: '2026-11-26',
      distance_sales_version: '2026-11-26',
      legal_accepted_at: new Date().toISOString(),
      acceptance_ip_hash: hashIdentifier(ip),
    }).select('*').single();
    if (orderError || !order) {
      console.error('[create-order]', orderError?.message);
      return NextResponse.json({ error: 'Sipariş kaydedilemedi.' }, { status: 500 });
    }

    await supabase.from('profiles').upsert({
      id: `usr_${identity.uid.slice(0, 40)}`,
      auth_user_id: identity.uid,
      phone,
      full_name: sanitizePlainText(payload.customerName, 100),
      email: identity.email || null,
      role: 'customer',
      updated_at: new Date().toISOString(),
    }, { onConflict: 'phone' });

    return NextResponse.json({ success: true, order: {
      id: order.id,
      orderNumber: order.order_number,
      status: order.status,
      totalAmount: Number(order.total_amount),
      deliveryFee: Number(order.delivery_fee),
      discountAmount: Number(order.discount_amount),
      finalAmount: Number(order.final_amount),
      estimatedDeliveryMinutes: Number(order.estimated_delivery_minutes),
      createdAt: order.created_at,
    } }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Sunucu hatası.';
    const safe = message.startsWith('Ürün stokta değil:') ? message : 'Sipariş işlenemedi.';
    console.error('[create-order]', message);
    return NextResponse.json({ error: safe }, { status: 500 });
  }
}
