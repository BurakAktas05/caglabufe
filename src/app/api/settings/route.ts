import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/server/supabaseAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('system_settings')
      .select('settings')
      .eq('id', 'current')
      .maybeSingle();

    if (error || !data?.settings) {
      return NextResponse.json({ success: false, settings: null }, { status: 404 });
    }

    const publicSettings = { ...(data.settings as Record<string, unknown>) };
    // Strip sensitive fields from public view
    delete publicSettings.adminPassword;
    delete publicSettings.netgsmApiKey;
    delete publicSettings.netgsmUsercode;
    delete publicSettings.netgsmPassword;

    return NextResponse.json(
      { success: true, settings: publicSettings },
      { headers: { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120' } }
    );
  } catch (err) {
    console.warn('[public-settings]', err instanceof Error ? err.message : err);
    return NextResponse.json({ success: false, settings: null }, { status: 500 });
  }
}
