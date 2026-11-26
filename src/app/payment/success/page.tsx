'use client';

import { useEffect } from 'react';
import { CircleCheckBig } from 'lucide-react';

export default function PaymentSuccessPage() {
  useEffect(() => {
    // If running inside PayTR iframe, breakout to parent window after short confirmation
    if (typeof window !== 'undefined' && window.top && window.top !== window.self) {
      const timer = setTimeout(() => {
        try {
          window.top!.location.href = '/?payment=success';
        } catch {
          // ignore cross-origin error if top is restricted
        }
      }, 1800);
      return () => clearTimeout(timer);
    }
  }, []);

  return (
    <main className="legal-status">
      <CircleCheckBig size={54} color="#16a34a" />
      <h1>Ödeme bildiriminiz alındı</h1>
      <p>Kesin ödeme durumu PayTR bildirimi doğrulandıktan sonra siparişinize yansır.</p>
      <a href="/?payment=success" target="_top">Siparişimi takip et</a>
    </main>
  );
}
