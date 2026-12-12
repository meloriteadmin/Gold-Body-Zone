// Both current and retired orders resolve to the original payment ledger.
export async function findPaymentByOrder(prisma, orderId, options = {}) {
  const current = await prisma.payment.findUnique({
    where: { cashfreeOrderId: String(orderId) }, ...options,
  });
  if (current) return current;
  const previous = await prisma.paymentOrder.findUnique({ where: { orderId: String(orderId) } });
  return previous ? prisma.payment.findUnique({ where: { id: previous.paymentId }, ...options }) : null;
}
