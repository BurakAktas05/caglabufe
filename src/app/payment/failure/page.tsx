'use client';

import { CircleX } from 'lucide-react';

export default function PaymentFailurePage() {
  return (
    <main className="legal-status">
      <CircleX size={54} color="#dc2626" />
      <h1>Ödeme tamamlanamadı</h1>
      <p>Kartınızdan ücret alındığını düşünüyorsanız yeni ödeme yapmadan önce bankanızı veya bizi arayın.</p>
      <a href="/" target="_top">Mağazaya dön</a>
    </main>
  );
}
