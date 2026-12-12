/**
 * Verifies a Cashfree redirect return order against the backend without
 * trusting URL parameters alone. Always settles to a terminal outcome
 * ('confirmed' | 'pending' | 'failed' | 'error') so UI spinners never hang.
 */
export async function verifyReturnedOrder({
  orderId,
  statusToken: paramStatusToken = null,
  readCheckoutSession,
  saveCheckoutSession,
  verifyOrderPayment,
  accessToken = null,
  refreshRegistrations = null,
  maxAttempts = 1,
  delayMs = 3000,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  if (!orderId) {
    return {
      status: 'error',
      registration: null,
      statusToken: null,
      error: 'Missing Cashfree order ID for verification.',
    };
  }

  const saved = readCheckoutSession ? readCheckoutSession(orderId) : null;
  const effectiveStatusToken = paramStatusToken || saved?.statusToken || undefined;

  try {
    let res;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      res = await verifyOrderPayment({ orderId, statusToken: effectiveStatusToken }, accessToken);
      if (res?.registration?.paymentStatus !== 'PENDING' || attempt === maxAttempts - 1) break;
      await wait(delayMs);
    }

    const registration = res?.registration || null;
    const statusToken = res?.statusToken || saved?.statusToken || null;

    if (res?.statusToken && saveCheckoutSession) {
      saveCheckoutSession({
        orderId,
        statusToken: res.statusToken,
        registrationId: registration?.id,
      });
    }

    if (accessToken && refreshRegistrations) {
      await refreshRegistrations().catch(() => {});
    }

    const isConfirmed =
      registration?.paymentStatus === 'PAID' &&
      registration?.registrationStatus === 'CONFIRMED';

    if (isConfirmed) {
      return {
        status: 'confirmed',
        registration,
        statusToken,
        error: '',
      };
    }

    if (registration?.paymentStatus === 'FAILED') {
      return {
        status: 'failed',
        registration,
        statusToken,
        error: 'Payment failed. You are not enrolled. You can retry registration or contact the event administrator.',
      };
    }

    return {
      status: 'pending',
      registration,
      statusToken,
      error: 'Payment verification is pending. You are not enrolled yet. If money was deducted, do not pay again; check status shortly.',
    };
  } catch (err) {
    return {
      status: 'error',
      registration: null,
      statusToken: saved?.statusToken || null,
      error:
        err?.message ||
        'Unable to verify payment right now. Do not pay again if money was deducted; check status shortly.',
    };
  }
}
