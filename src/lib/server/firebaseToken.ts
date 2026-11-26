import 'server-only';

import { decodeProtectedHeader, importX509, jwtVerify, type JWTPayload } from 'jose';

const CERT_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let certificateCache: { expiresAt: number; values: Record<string, string> } | null = null;

export interface FirebaseIdentity {
  uid: string;
  email?: string;
  phoneNumber?: string;
  provider?: string;
}

function parseMaxAge(cacheControl: string | null): number {
  const match = cacheControl?.match(/max-age=(\d+)/i);
  return match ? Number(match[1]) : 3600;
}

async function getCertificates(): Promise<Record<string, string>> {
  if (certificateCache && certificateCache.expiresAt > Date.now()) {
    return certificateCache.values;
  }

  const response = await fetch(CERT_URL, { cache: 'no-store' });
  if (!response.ok) throw new Error('Firebase sertifikaları alınamadı.');
  const values = (await response.json()) as Record<string, string>;
  certificateCache = {
    values,
    expiresAt: Date.now() + parseMaxAge(response.headers.get('cache-control')) * 1000,
  };
  return values;
}

function getBearerToken(request: Request): string | null {
  const value = request.headers.get('authorization');
  if (!value?.startsWith('Bearer ')) return null;
  return value.slice(7).trim() || null;
}

export async function verifyFirebaseRequest(request: Request): Promise<FirebaseIdentity | null> {
  const token = getBearerToken(request);
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!token || !projectId) return null;

  try {
    const { kid, alg } = decodeProtectedHeader(token);
    if (!kid || alg !== 'RS256') return null;
    const certificates = await getCertificates();
    const certificate = certificates[kid];
    if (!certificate) return null;

    const publicKey = await importX509(certificate, 'RS256');
    const { payload } = await jwtVerify(token, publicKey, {
      algorithms: ['RS256'],
      audience: projectId,
      issuer: `https://securetoken.google.com/${projectId}`,
    });

    const firebase = payload.firebase as { sign_in_provider?: string } | undefined;
    return mapIdentity(payload, firebase?.sign_in_provider);
  } catch (error) {
    console.warn('[firebase-token] Geçersiz kimlik belirteci:', error instanceof Error ? error.message : 'unknown');
    return null;
  }
}

function mapIdentity(payload: JWTPayload, provider?: string): FirebaseIdentity | null {
  if (!payload.sub) return null;
  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    phoneNumber: typeof payload.phone_number === 'string' ? payload.phone_number : undefined,
    provider,
  };
}

