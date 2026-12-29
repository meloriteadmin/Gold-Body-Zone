import { createPortal } from 'react-dom';
import { Z_INDEX } from '../../constants/zIndex.js';
import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CreditCard,
  Loader2,
  User,
  X,
} from 'lucide-react';
import { StatusBadge } from '../common/StatusBadge.jsx';
import { formatDateTime, formatFee } from '../../utils/formatters.js';
import { apiClient } from '../../lib/apiClient.js';
import { PaymentVerificationDetails } from './PaymentVerificationDetails.jsx';

const REGISTRATION_STATUS_OPTIONS = [
  { value: 'CONFIRMED', label: 'Confirmed' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

export function getStatusBadgeVariant(status) {
  switch (status) {
    case 'PAID':
      return 'paid';
    case 'CONFIRMED':
      return 'confirmed';
    case 'FAILED':
      return 'failed';
    case 'CANCELLED':
      return 'cancelled';
    case 'REFUNDED':
      return 'refunded';
    default:
      return 'pending';
  }
}

export function formatStatusLabel(status, fallback = '—') {
  if (!status || typeof status !== 'string') return fallback;
  return status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();
}

export function RegistrationDetailModal({
  registration: savedRegistration,
  onClose,
  onUpdateStatus,
  onPaymentUpdated,
  canManageRefunds = false,
}) {
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [error, setError] = useState('');
  const [refunds, setRefunds] = useState([]);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundNote, setRefundNote] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [onlineResult, setOnlineResult] = useState(null);
  const [checkingOnline, setCheckingOnline] = useState(false);
  const currentResult = onlineResult?.registration?.id === savedRegistration?.id ? onlineResult : null;
  const registration = savedRegistration;

  useEffect(() => {
    setOnlineResult(null);
    setCheckingOnline(false);
  }, [savedRegistration?.id]);

  const checkOnline = async () => {
    setCheckingOnline(true);
    setError('');
    try {
      const result = await apiClient.verifyRegistrationPayment(null, registration.id);
      if (result.registration?.id === registration.id) {
        setOnlineResult(result);
        onPaymentUpdated?.(result.registration);
      }
    } catch (error) {
      setError(error.message || 'Could not check Cashfree.');
    } finally {
      setCheckingOnline(false);
    }
  };


  useEffect(() => {
    if (!registration?.id) return;
    let active = true;
    apiClient.fetchRefunds(registration.id)
      .then((data) => { if (active) setRefunds(data.refunds || []); })
      .catch(() => { if (active) setRefunds([]); });
    return () => { active = false; };
  }, [registration?.id]);

  if (!registration) return null;

  const payment = registration.payment;
  const effectivePaymentStatus = payment?.status || registration.paymentStatus;

  const handleStatusChange = async (nextStatus) => {
    if (!onUpdateStatus || nextStatus === registration.registrationStatus) return;
    setError('');
    setUpdatingStatus(true);
    try {
      await onUpdateStatus(registration.id, nextStatus);
    } catch (err) {
      setError(err.message || 'Failed to update registration status.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const submitRefund = async (event) => {
    event.preventDefault();
    setError('');
    setRefundBusy(true);
    try {
      await apiClient.requestRefund(registration.id, {
        requestId, amount: Number(refundAmount), note: refundNote.trim(),
      });
      const data = await apiClient.fetchRefunds(registration.id);
      setRefunds(data.refunds || []);
      setRequestId(crypto.randomUUID());
      setRefundAmount('');
      setRefundNote('');
    } catch (err) { setError(err.message || 'Refund request failed. Reconcile before retrying.'); }
    finally { setRefundBusy(false); }
  };

  const reconcileRefund = async () => {
    setRefundBusy(true);
    setError('');
    try {
      const data = await apiClient.reconcileRefunds(registration.id);
      setRefunds(data.refunds || []);
    } catch (err) { setError(err.message || 'Refund reconciliation failed.'); }
    finally { setRefundBusy(false); }
  };

  return createPortal(
    <div className={`fixed inset-0 ${Z_INDEX.MODAL_OVERLAY} flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm`}>
      <div className={`relative ${Z_INDEX.MODAL} flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#171717] shadow-2xl`}>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <div>
            <p className="font-mono text-xs font-bold tracking-wider text-[#F15A24] uppercase">
              {registration.registrationCode}
            </p>
            <h2 className="font-display text-2xl font-extrabold tracking-wide text-white uppercase">
              {registration.participantName}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#A1A1AA] hover:bg-white/5 hover:text-white"
            aria-label="Close registration details"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          {error && (
            <div
              role="alert"
              className="flex items-center gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {/* Status Summary + Optional Registration Status Control */}
          <div className="flex flex-col justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#222222] p-4 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-6">
              <div>
                <p className="text-[10px] font-semibold tracking-wider text-[#A1A1AA] uppercase">
                  Registration Status
                </p>
                <div className="mt-1">
                  <StatusBadge
                    variant={getStatusBadgeVariant(
                      registration.registrationStatus
                    )}
                  >
                    {formatStatusLabel(registration.registrationStatus)}
                  </StatusBadge>
                </div>
              </div>

              <div>
                <p className="text-[10px] font-semibold tracking-wider text-[#A1A1AA] uppercase">
                  Payment Status
                </p>
                <div className="mt-1">
                  <StatusBadge
                    variant={getStatusBadgeVariant(effectivePaymentStatus)}
                  >
                    {formatStatusLabel(effectivePaymentStatus)}
                  </StatusBadge>
                </div>
              </div>
            </div>

            {onUpdateStatus && (
              <div className="flex items-center gap-2">
                <label
                  htmlFor="reg-status-select"
                  className="text-xs font-semibold text-[#A1A1AA]"
                >
                  Update Status:
                </label>
                <select
                  id="reg-status-select"
                  disabled={updatingStatus}
                  value={registration.registrationStatus}
                  onChange={(e) => handleStatusChange(e.target.value)}
                  className="rounded-lg border border-white/10 bg-[#171717] px-3 py-1.5 text-xs font-semibold text-white focus:border-[#F15A24] focus:outline-none disabled:opacity-50"
                >
                  {REGISTRATION_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {updatingStatus && (
                  <Loader2 className="h-4 w-4 animate-spin text-[#F15A24]" />
                )}
              </div>
            )}
          </div>

          {/* Participant & Competition Details */}
          <section className="rounded-xl border border-white/[0.08] bg-[#222222] p-5">
            <div className="flex items-center gap-2 border-b border-white/[0.08] pb-3">
              <User className="h-4 w-4 text-[#F15A24]" />
              <h3 className="font-display text-lg font-bold tracking-wide text-white uppercase">
                Participant &amp; Competition Information
              </h3>
            </div>

            <dl className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Trunk Number
                </dt>
                <dd className="mt-1 font-mono font-bold text-[#F15A24]">
                  {registration.trunkNumber !== null && registration.trunkNumber !== undefined
                    ? `${registration.trunkNumber}`
                    : 'Not Assigned'}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Registration ID
                </dt>
                <dd className="mt-1 font-mono font-bold text-white">
                  {registration.registrationCode}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Participant Name
                </dt>
                <dd className="mt-1 font-semibold text-white">
                  {registration.participantName}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Email
                </dt>
                <dd className="mt-1 break-all text-white">
                  {registration.email}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Mobile Number
                </dt>
                <dd className="mt-1 text-white">{registration.mobileNumber}</dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Gender
                </dt>
                <dd className="mt-1 text-white">
                  {formatStatusLabel(registration.gender)}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">Age</dt>
                <dd className="mt-1 text-white">{registration.age} years</dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Height
                </dt>
                <dd className="mt-1 text-white">{registration.heightCm} cm</dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Weight
                </dt>
                <dd className="mt-1 text-white">{registration.weightKg} kg</dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  District
                </dt>
                <dd className="mt-1 text-white">{registration.district}</dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Representing &amp; Gym
                </dt>
                <dd className="mt-1 text-white">
                  {registration.representingType === 'INDIVIDUAL'
                    ? 'Individual'
                    : `Gym: ${registration.gymName || 'Not Specified'}`}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Competition Name
                </dt>
                <dd className="mt-1 font-semibold text-white">
                  {registration.competition?.name || 'Not Available'}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Selected Category
                </dt>
                <dd className="mt-1 text-white">
                  {registration.category
                    ? `${registration.category.gender}: ${registration.category.name}`
                    : 'Not Available'}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Group / Division
                </dt>
                <dd className="mt-1 text-white">
                  {registration.group?.name ||
                    registration.groupName ||
                    'None / Open'}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Registration Source
                </dt>
                <dd className="mt-1 font-semibold text-white">
                  {registration.isManual
                    ? 'Admin Manual Registration'
                    : 'Online Registration'}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Registration Date
                </dt>
                <dd className="mt-1 text-white">
                  {formatDateTime(registration.createdAt)}
                </dd>
              </div>
            </dl>
          </section>
          {payment?.cashfreeOrderId && (
            <section className="rounded-xl border border-white/[0.08] bg-[#222222] p-5">
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-display text-lg font-bold uppercase text-white">Refund history</h3>
                {canManageRefunds && <button type="button" disabled={refundBusy} onClick={reconcileRefund} className="text-xs font-semibold text-[#F15A24] disabled:opacity-50">Reconcile with Cashfree</button>}
              </div>
              <div className="mt-4 space-y-2 text-sm text-zinc-300">
                {refunds.length ? refunds.map((item) => (
                  <div key={item.id} className="flex flex-wrap justify-between gap-2 rounded-lg border border-white/10 p-3">
                    <span>{formatFee(item.amount)} · {item.status}</span>
                    <span className="font-mono text-xs">{item.cashfreeRefundId}</span>
                  </div>
                )) : <p>No refunds recorded.</p>}
              </div>
              {canManageRefunds && payment.status === 'PAID' && payment.confirmationType === 'CASHFREE' && (
                <form onSubmit={submitRefund} className="mt-5 space-y-3 border-t border-white/10 pt-4">
                  <p className="text-xs text-zinc-400">Only super administrators can request a refund. The payment remains paid until Cashfree confirms the full amount was refunded.</p>
                  <label className="block text-xs text-zinc-300">Refund amount (INR)
                    <input type="number" min="0.01" max={payment.amount} step="0.01" required value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} className="mt-1 w-full rounded-lg border border-white/10 bg-[#171717] p-2 text-white" />
                  </label>
                  <label className="block text-xs text-zinc-300">Reason
                    <input type="text" minLength={5} maxLength={250} required value={refundNote} onChange={(e) => setRefundNote(e.target.value)} className="mt-1 w-full rounded-lg border border-white/10 bg-[#171717] p-2 text-white" />
                  </label>
                  <button type="submit" disabled={refundBusy} className="rounded-lg bg-[#F15A24] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{refundBusy ? 'Processing…' : 'Request Cashfree refund'}</button>
                </form>
              )}
            </section>
          )}

          {/* Payment Information (Strictly database-backed, read-only) */}
          <section className="rounded-xl border border-white/[0.08] bg-[#222222] p-5">
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
              <div className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-[#F15A24]" />
                <h3 className="font-display text-lg font-bold tracking-wide text-white uppercase">
                  Payment Information
                </h3>
              </div>
              <button type="button" onClick={checkOnline} disabled={checkingOnline}
                className="rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                {checkingOnline ? 'Checking…' : 'Check Online'}
              </button>
            </div>
            <PaymentVerificationDetails registration={registration} result={currentResult} />

            <dl className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Payment Method
                </dt>
                <dd className="mt-1 font-semibold text-white">
                  {registration.paymentMethod ||
                    (registration.isManual
                      ? 'Offline'
                      : payment?.cashfreeOrderId
                        ? 'Cashfree Gateway (Online)'
                        : 'Not Available')}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Cashfree Order ID
                </dt>
                <dd className="mt-1 font-mono text-white">
                  {payment?.cashfreeOrderId ||
                    (registration.isManual
                      ? 'Offline Transaction (No gateway required)'
                      : 'Not Available')}
                </dd>
              </div>
              {payment?.cashfreePaymentId && (
                <div>
                  <dt className="font-semibold text-[#A1A1AA] uppercase">
                    Cashfree Payment ID
                  </dt>
                  <dd className="mt-1 font-mono text-white">
                    {payment.cashfreePaymentId}
                  </dd>
                </div>
              )}
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Transaction Amount
                </dt>
                <dd className="mt-1 font-semibold text-white">
                  {payment?.amount !== null && payment?.amount !== undefined
                    ? formatFee(payment.amount)
                    : 'Not Available'}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Payment Date
                </dt>
                <dd className="mt-1 text-white">
                  {payment?.paidAt
                    ? formatDateTime(payment.paidAt)
                    : 'Not Available'}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-[#A1A1AA] uppercase">
                  Payment Status
                </dt>
                <dd className="mt-1 font-semibold text-white">
                  {formatStatusLabel(effectivePaymentStatus)}
                </dd>
              </div>
            </dl>

            
          </section>
        </div>

        <div className="flex justify-end border-t border-white/[0.08] bg-[#101010] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/10 bg-[#222222] px-5 py-2.5 text-xs font-semibold text-white hover:border-[#F15A24]/50"
          >
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
