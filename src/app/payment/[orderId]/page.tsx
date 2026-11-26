import { PaytrCheckout } from '@/components/PaytrCheckout';

export default async function PaymentPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  return <PaytrCheckout orderId={orderId} />;
}
