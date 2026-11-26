import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';

import {
  ADMIN_COOKIE_NAME,
  adminSessionMaxAge,
  createAdminSessionToken,
  verifyAdminPassword,
} from '@/lib/server/adminSession';
import { consumeRateLimit } from '@/lib/server/rateLimit';
import { getClientIp, hasTrustedOrigin } from '@/lib/server/requestSecurity';

export const runtime = 'nodejs';

const LoginSchema = z.object({ password: z.string().min(1).max(256) }).strict();

export async function POST(request: NextRequest) {
  try {
    if (!hasTrustedOrigin(request)) {
      return NextResponse.json({ success: false, error: 'Geçersiz istek kaynağı.' }, { status: 403 });
    }
    if (Number(request.headers.get('content-length') || 0) > 4096) {
      return NextResponse.json({ success: false, error: 'İstek çok büyük.' }, { status: 413 });
    }

    const input = LoginSchema.safeParse(await request.json());
    if (!input.success) {
      return NextResponse.json({ success: false, error: 'Geçersiz giriş isteği.' }, { status: 400 });
    }

    const ip = getClientIp(request);
    const allowed = await consumeRateLimit({
      action: 'admin-login',
      identifier: ip,
      limit: 5,
      windowSeconds: 15 * 60,
    });
    if (!allowed) {
      return NextResponse.json(
        { success: false, error: 'Çok fazla giriş denemesi. 15 dakika sonra tekrar deneyin.', locked: true },
        { status: 429 }
      );
    }

    if (!verifyAdminPassword(input.data.password)) {
      return NextResponse.json({ success: false, error: 'Kullanıcı adı veya şifre hatalı.' }, { status: 401 });
    }

    const token = await createAdminSessionToken();
    const cookieStore = await cookies();
    cookieStore.set(ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/',
      maxAge: adminSessionMaxAge,
    });
    cookieStore.set('cagla_admin_token', '', { httpOnly: true, path: '/', maxAge: 0 });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[admin-login]', error);
    return NextResponse.json({ success: false, error: 'Güvenli giriş servisi kullanılamıyor.' }, { status: 503 });
  }
}
