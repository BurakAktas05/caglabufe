'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { LoaderCircle, ShieldCheck } from 'lucide-react';
import { authenticatedFetch } from '@/lib/apiAuth';

export function PaytrCheckout({ orderId }: { orderId: string }) {
  const [iframeUrl, setIframeUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    authenticatedFetch('/api/payments/paytr/token', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId }),
    }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Ödeme ekranı açılamadı.');
      if (active) setIframeUrl(data.iframeUrl);
    }).catch((reason) => active && setError(reason instanceof Error ? reason.message : 'Ödeme ekranı açılamadı.'));
    return () => { active = false; };
  }, [orderId]);
  if (error) return <main className="legal-status"><h1>Ödeme başlatılamadı</h1><p>{error}</p><Link href="/">Mağazaya dön</Link></main>;
  if (!iframeUrl) return <main className="legal-status"><LoaderCircle className="spin" /><h1>Güvenli ödeme hazırlanıyor</h1><p>Lütfen bekleyin…</p></main>;
  return <main style={{ minHeight: '100vh', background: '#f8fafc', padding: 12 }}><div style={{ maxWidth: 860, margin: '0 auto' }}>
    <p style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'center', color: '#166534', fontWeight: 700 }}><ShieldCheck size={20} /> Kart bilgileriniz PayTR güvenli ödeme alanında işlenir; Çağla Büfe tarafından görülmez.</p>
    <iframe title="PayTR Güvenli Ödeme" src={iframeUrl} style={{ width: '100%', minHeight: 760, border: 0, background: '#fff', borderRadius: 16 }} allow="payment" />
  </div></main>;
}
