import 'server-only';

import { getSupabaseAdmin } from './supabaseAdmin';
import { hashIdentifier } from './requestSecurity';

export async function consumeRateLimit(options: {
  action: string;
  identifier: string;
  limit: number;
  windowSeconds: number;
}): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc('consume_rate_limit', {
    p_key: hashIdentifier(options.identifier),
    p_action: options.action,
    p_limit: options.limit,
    p_window_seconds: options.windowSeconds,
  });

  if (error) {
    console.error('[rate-limit]', error.message);
    return false;
  }
  return data === true;
}

