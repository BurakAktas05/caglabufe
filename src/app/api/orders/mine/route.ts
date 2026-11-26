import { NextRequest, NextResponse } from 'next/server';

import { verifyFirebaseRequest } from '@/lib/server/firebaseToken';
import { getSupabaseAdmin } from '@/lib/server/supabaseAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const identity = await verifyFirebaseRequest(request);
  if (!identity) return NextResponse.json({ error: 'Oturum gerekli.' }, { status: 401 });

  const { data, error } = await getSupabaseAdmin()
    .from('orders')
    .select('id,order_number,user_id,customer_name,customer_phone,items,total_amount,delivery_fee,final_amount,discount_amount,applied_campaign_id,address,payment_method,payment_status,order_note,status,estimated_delivery_minutes,created_at,updated_at')
    .eq('user_id', identity.uid)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) return NextResponse.json({ error: 'Siparişler alınamadı.' }, { status: 500 });
  return NextResponse.json({ orders: data || [] }, { headers: { 'Cache-Control': 'no-store' } });
}
