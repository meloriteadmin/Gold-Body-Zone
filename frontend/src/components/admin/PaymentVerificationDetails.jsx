import { formatDateTime } from '../../utils/formatters.js';

const issueLabels = {
  DUPLICATE_TRANSACTION_DETAILS: 'Cashfree returned conflicting details for the same transaction.',
  INCOMPLETE_ORDER_CHECK: 'Some linked orders could not be checked.',
  INVALID_SUCCESS_EVIDENCE: 'Cashfree reported a success without matching transaction details.',
  MULTIPLE_SUCCESSFUL_TRANSACTIONS: 'Multiple successful transactions. Review before issuing any refund.',
  ONLINE_SUCCESS_AFTER_MANUAL_CONFIRMATION: 'An online payment also succeeded after offline confirmation.',
  ORDER_AMOUNT_MISMATCH: 'Cashfree order amount does not match the entry fee.',
  ORDER_UNAVAILABLE: 'Cashfree order or transaction history is unavailable.',
  PAID_ORDER_WITHOUT_SUCCESS: 'Cashfree reports a paid order without a verified successful transaction.',
  RATE_LIMITED: 'Cashfree limited verification requests. Check again shortly.',
  STORED_PAID_NOT_CONFIRMED_BY_CASHFREE: 'The stored Paid status could not be confirmed with Cashfree.',
  STORED_TRANSACTION_MISMATCH: 'Cashfree returned a different success from the recorded transaction.',
  TRANSACTION_ALREADY_LINKED: 'The transaction is already linked to another registration.',
  TRANSACTION_AMOUNT_OR_CURRENCY_MISMATCH: 'Transaction amount or currency does not match the entry fee.',
  TRANSACTION_ORDER_MISMATCH: 'A transaction did not match its Cashfree order.',
};

function amountLabel(paisa, currency) {
  return paisa == null || !currency ? '' : `${currency} ${(paisa / 100).toFixed(2)}`;
}

export function PaymentVerificationDetails({ registration, result }) {
  const payment = registration.payment;
  const verification = result?.verification || payment?.cashfreeVerification;
  const status = result?.status || verification?.status || 'Not checked';
  const type = payment?.confirmationType;
  const confirmedAt = type === 'CASHFREE' ? payment.cashfreeConfirmedAt : payment?.manualConfirmation?.confirmedAt;
  return (
    <div className="mt-3 space-y-2 text-xs text-zinc-300" aria-live="polite">
      <p>Stored status <strong>{registration.paymentStatus}</strong> · Cashfree <strong>{status.replaceAll('_', ' ')}</strong></p>
      <p>{type === 'CASHFREE' ? 'Verified online by Cashfree' : type === 'MANUAL' ? 'Manually confirmed offline' : 'No verified payment evidence'}</p>
      <p>Order {payment?.cashfreeOrderId || '—'} · Transaction {payment?.cashfreePaymentId || '—'} · {amountLabel(payment?.amount == null ? null : Math.round(payment.amount * 100), payment?.currency) || '—'}</p>
      <p>Payment source {payment?.verificationSource || '—'} · Verified {confirmedAt ? formatDateTime(confirmedAt) : '—'}</p>
      <p>Latest check {payment?.cashfreeCheckedAt ? formatDateTime(payment.cashfreeCheckedAt) : '—'}{verification?.source && ` · ${verification.source}`}</p>
      {payment?.manualConfirmation && (
        <p>Confirmed by {payment.manualConfirmation.adminId} on {formatDateTime(payment.manualConfirmation.confirmedAt)}
          {payment.manualConfirmation.reference && ` · ${payment.manualConfirmation.reference}`}</p>
      )}
      {Boolean(verification?.issues?.length) && (
        <div className="text-amber-200">
          <p className="font-semibold">Administrator review</p>
          <ul className="list-disc pl-4">
            {verification.issues.map((issue) => <li key={issue}>{issueLabels[issue] || issue.replaceAll('_', ' ')}</li>)}
          </ul>
        </div>
      )}
      {Boolean(verification?.orders?.length) && (
        <details>
          <summary className="cursor-pointer font-semibold">Cashfree orders and attempts</summary>
          {verification.orders.map((order) => (
            <div key={order.orderId} className="mt-2">
              <p>{order.orderId} · {order.orderStatus || order.status}</p>
              {order.attempts.map((attempt, index) => (
                <p key={`${attempt.id}:${index}`} className="pl-3">{attempt.id} · {attempt.status} · {amountLabel(attempt.amount, attempt.currency) || '—'}</p>
              ))}
            </div>
          ))}
          {verification.transactions.length > 1 && (
            <p className="mt-2">Verified transaction IDs {verification.transactions.map(({ id }) => id).join(', ')}</p>
          )}
        </details>
      )}
    </div>
  );
}
