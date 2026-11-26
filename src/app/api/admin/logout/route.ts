import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { ADMIN_COOKIE_NAME } from '@/lib/server/adminSession';

/**
 * Admin Logout Endpoint
 * Clears the httpOnly admin session cookie.
 */
export async function POST() {
  try {
    const cookieStore = await cookies();
    cookieStore.set(ADMIN_COOKIE_NAME, '', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/',
      maxAge: 0, // Expire immediately
    });
    cookieStore.set('cagla_admin_token', '', { httpOnly: true, path: '/', maxAge: 0 });

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error('[Admin Logout Error]', error);
    return NextResponse.json({ success: false, error: 'Sunucu hatası.' }, { status: 500 });
  }
}
