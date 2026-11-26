'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';

export default function PrivacyRequestPage() {
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setLoading(true); setStatus('');
    const form = new FormData(event.currentTarget);
    const response = await fetch('/api/privacy-requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(form)) });
    const data = await response.json(); setLoading(false);
    setStatus(response.ok ? `Başvurunuz alındı. Referans: ${data.reference}` : data.error);
    if (response.ok) event.currentTarget.reset();
  }
  return <main className="legal-page"><Link href="/">← Mağazaya dön</Link><h1>KVKK ve Hesap Silme Başvurusu</h1><p>KVKK kapsamındaki bilgi, erişim, düzeltme, silme veya itiraz talebinizi gönderin. Kimlik doğrulaması için sizinle yalnız verdiğiniz iletişim bilgisinden irtibat kurulur. Başvurular kural olarak en geç 30 gün içinde sonuçlandırılır.</p>
    <form onSubmit={submit} className="legal-form">
      <label>Talep türü<select name="requestType" required defaultValue="deletion"><option value="access">Verilerime erişim</option><option value="correction">Düzeltme</option><option value="deletion">Hesap/veri silme</option><option value="objection">İtiraz</option><option value="information">Bilgi alma</option></select></label>
      <label>E-posta<input name="contactEmail" type="email" autoComplete="email" /></label>
      <label>Telefon<input name="contactPhone" type="tel" autoComplete="tel" /></label>
      <label>Açıklama<textarea name="details" minLength={10} maxLength={2000} required rows={7} /></label>
      <button disabled={loading}>{loading ? 'Gönderiliyor…' : 'Başvuruyu gönder'}</button>
    </form>{status && <p role="status"><strong>{status}</strong></p>}
  </main>;
}
