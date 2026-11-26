'use client';

import Link from 'next/link';
import Script from 'next/script';
import { useEffect, useState } from 'react';

type Consent = 'accepted' | 'rejected' | null;
const STORAGE_KEY = 'caglabufe_cookie_consent_v1';

export function ConsentAnalytics({ measurementId }: { measurementId?: string }) {
  const [consent, setConsent] = useState<Consent>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    setConsent(saved === 'accepted' || saved === 'rejected' ? saved : null);
    setReady(true);
  }, []);
  const choose = (value: Exclude<Consent, null>) => {
    localStorage.setItem(STORAGE_KEY, value);
    setConsent(value);
  };
  return <>
    {consent === 'accepted' && measurementId ? <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}`} strategy="afterInteractive" />
      <Script id="google-analytics-consented" strategy="afterInteractive">{`
        window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}
        gtag('consent','default',{'analytics_storage':'granted'});gtag('js',new Date());
        gtag('config','${measurementId}',{'page_path':window.location.pathname,'anonymize_ip':true});
      `}</Script>
    </> : null}
    {ready && consent === null ? <aside className="cookie-banner" role="dialog" aria-label="Çerez tercihleri">
      <p><strong>Çerez tercihiniz</strong><br />Zorunlu depolama sipariş ve oturum için kullanılır. Analitik yalnız kabul ederseniz çalışır. <Link href="/cookies">Ayrıntılar</Link></p>
      <div><button type="button" onClick={() => choose('rejected')}>Reddet</button><button type="button" onClick={() => choose('accepted')}>Kabul et</button></div>
    </aside> : null}
  </>;
}
