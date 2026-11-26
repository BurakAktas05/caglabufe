import Link from 'next/link';

export const metadata = { title: 'Çerez Politikası' };
export default function CookiesPage() {
  return <main className="legal-page"><Link href="/">← Mağazaya dön</Link><h1>Çerez ve Yerel Depolama Politikası</h1><p><strong>Son güncelleme:</strong> 26 Kasım 2026</p>
    <h2>Zorunlu kullanım</h2><p>Sepet, dil, adres tercihi, oturum güvenliği ve çerez tercihiniz cihazınızdaki yerel depolamada tutulur. Bunlar sipariş hizmetinin çalışması ve güvenliği için gereklidir.</p>
    <h2>Analitik</h2><p>Google Analytics yalnız “Kabul et” seçildiğinde yüklenir. Reddederseniz analitik tanımlayıcı kurulmaz. Tercihinizi tarayıcı site verilerini temizleyerek sıfırlayabilirsiniz.</p>
    <h2>Üçüncü taraflar</h2><p>Google/Firebase oturum açma ve PayTR ödeme ekranı kullanıldığında bu sağlayıcıların zorunlu güvenlik depolaması kendi alan adlarında çalışabilir.</p>
    <p><Link href="/privacy">KVKK aydınlatma metni</Link> · <Link href="/privacy-request">Veri/hak başvurusu</Link></p>
  </main>;
}
