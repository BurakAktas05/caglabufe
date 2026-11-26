import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/server/adminSession';
import { getSupabaseAdmin } from '@/lib/server/supabaseAdmin';
import { hasTrustedOrigin } from '@/lib/server/requestSecurity';

export async function POST(request: NextRequest) {
  try {
    if (!(await isAdminAuthenticated())) {
      return NextResponse.json({ success: false, error: 'Yetkisiz erişim.' }, { status: 401 });
    }
    if (!hasTrustedOrigin(request)) {
      return NextResponse.json({ success: false, error: 'Geçersiz istek kaynağı.' }, { status: 403 });
    }

    const supabaseAdmin = getSupabaseAdmin();

    // Delete all orders
    const { error: ordErr } = await supabaseAdmin.from('orders').delete().neq('id', 'keep_none');
    if (ordErr) {
      return NextResponse.json({ success: false, error: ordErr.message }, { status: 500 });
    }

    // Delete push subscriptions
    await supabaseAdmin.from('push_subscriptions').delete().neq('id', 'keep_none');

    return NextResponse.json({
      success: true,
      message: 'Tüm eski test siparişleri ve işlem kayıtları başarıyla temizlendi! Sistem bebek gibi tertemiz.',
    });
  } catch (error: unknown) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Temizleme başarısız' },
      { status: 500 }
    );
  }
}
