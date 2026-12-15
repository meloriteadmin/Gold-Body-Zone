/**
 * Verifies a Cashfree redirect return order against the backend without
 * trusting URL parameters alone. Always settles to a terminal outcome
 * ('confirmed' | 'pending' | 'failed' | 'error') so UI spinners never hang.
 */
export async function verifyReturnedOrder({
  orderId,
  statusToken: paramStatusToken = null,
  readCheckoutSession,
  registrationId = null,
  competitionId = null,
  competitionRoute = null,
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
  const expectedRegistrationId = registrationId || saved?.registrationId;
  const effectiveStatusToken = paramStatusToken || saved?.statusToken || undefined;

  try {
    let res;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      res = await verifyOrderPayment({ orderId, statusToken: effectiveStatusToken }, accessToken);
      if (res?.orderId === orderId && res.ended === true) {
        return { status: 'failed', ended: true, registration: null, retryAllowed: false,
          statusToken: null, error: 'Payment was not completed. You have not been registered. Please try again.' };
      }
      if (res?.orderId !== orderId || !res.registration?.id ||
        (expectedRegistrationId && res.registration.id !== expectedRegistrationId) ||
        (competitionId && res.registration.competitionId !== competitionId) ||
        (competitionRoute && ![res.registration.competitionId, res.registration.competition?.slug]
          .some((key) => key?.toLowerCase() === competitionRoute.toLowerCase()))) {
        throw new Error('This payment result does not match the checkout. Open the original checkout to check payment.');
      }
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

    if (registration?.paymentStatus === 'PAID') {
      return { status: 'paid', registration, statusToken, retryAllowed: false,
        error: 'Payment verified. Contact the organizer about your registration status.' };
    }
    if (registration?.paymentStatus === 'REFUNDED') {
      return { status: 'refunded', registration, statusToken, retryAllowed: false, error: 'This payment was refunded.' };
    }

    if (registration?.paymentStatus === 'FAILED') {
      return {
        status: 'failed',
        registration,
        statusToken,
        retryAllowed: res.retryAllowed === true,
        error: res.retryAllowed
          ? 'Payment was not completed. You have not been registered. Please try again.'
          : 'Payment was not completed. You have not been registered. Please try again.',
      };
    }

    return {
      status: 'pending',
      registration,
      statusToken,
      retryAllowed: res.retryAllowed === true,
      error: 'We are verifying your payment. If money has been deducted, please do not pay again.',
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
