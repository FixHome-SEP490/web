import { ref } from 'vue';
import { ordersApi, type AdditionalCostRecord, type OrderEvidenceRecord, type ServiceOrderItem } from '../api/orders.api';
import { isCostUnderReview } from '../utils/extra-cost-dispute';
import { canDecideOfficialQuotation } from '../utils/quotation-decision';
import { userFacingError } from '../utils/user-facing-error';
import { bookingsApi } from '../api/bookings.api';
import { agreedInspectionFeeAmount, inspectionFeeError } from '../utils/inspection-fee';

export interface VisitOrderDetails {
  order: ServiceOrderItem;
  costs: AdditionalCostRecord[];
  invoice: Record<string, unknown> | null;
  evidence: OrderEvidenceRecord[];
  costsError: boolean;
  invoiceError: boolean;
  evidenceError: boolean;
}

/** Customer-only orchestration; amounts and decisions still come from existing APIs. */
export function useVisitOrderDetails(visitId: () => string, refresh: () => Promise<void>, isStopped: (orderId: string) => boolean = () => false) {
  const details = ref<Record<string, VisitOrderDetails>>({});
  const fresh = ref(false);
  const deciding = ref(false);
  const feedback = ref<{ orderId: string; error: boolean; text: string } | null>(null);
  /** A device's quotation refusal waiting for the customer's answer in the dialog. */
  const rejectPrompt = ref<{ orderId: string; amountVnd: number | null; acknowledged: boolean; reason?: string } | null>(null);
  let revision = 0;

  function invalidate() {
    fresh.value = false;
    return ++revision;
  }
  function clear() {
    details.value = {};
    feedback.value = null;
    rejectPrompt.value = null;
    return invalidate();
  }

  async function read(orderId: string, bookingId: string, version: number) {
    const groupId = visitId();
    const order = await ordersApi.getOrder(orderId);
    if (!order || order.id !== orderId || (order.bookingId && order.bookingId !== bookingId)
      || (order.visitGroupId && order.visitGroupId !== groupId)) throw new Error('Mismatched visit order');
    const repair = ['UNDER_REPAIR', 'COMPLETED'].includes(order.status.toUpperCase());
    const final = !!order.completionRequestedAt || order.status.toUpperCase() === 'COMPLETED';
    const [costs, invoice, evidence] = await Promise.allSettled([
      repair ? Promise.resolve().then(() => ordersApi.getAdditionalCosts(orderId)) : Promise.resolve([]),
      final ? Promise.resolve().then(() => ordersApi.getInvoice(orderId)) : Promise.resolve(null),
      Promise.resolve().then(() => ordersApi.getEvidence(orderId)),
    ]);
    if (version !== revision) return null;
    return {
      order,
      costs: costs.status === 'fulfilled' && Array.isArray(costs.value)
        ? costs.value.filter(cost => cost.serviceOrderId === orderId) : [],
      invoice: invoice.status === 'fulfilled' ? invoice.value : null,
      evidence: evidence.status === 'fulfilled' && Array.isArray(evidence.value) ? evidence.value : [],
      costsError: costs.status === 'rejected',
      invoiceError: invoice.status === 'rejected',
      evidenceError: evidence.status === 'rejected',
    } satisfies VisitOrderDetails;
  }

  function publish(next: Record<string, VisitOrderDetails>, version: number) {
    if (revision !== version) return;
    details.value = next;
    fresh.value = true;
  }

  function canDecideCost(bundle: VisitOrderDetails, cost: AdditionalCostRecord) {
    return !isStopped(bundle.order.id) && !bundle.order.workStopped && bundle.order.operationalDisposition !== 'STOPPED'
      && bundle.order.status.toUpperCase() === 'UNDER_REPAIR' && !bundle.order.completionRequestedAt
      && cost.serviceOrderId === bundle.order.id && cost.status === 'PENDING_APPROVAL' && !isCostUnderReview(cost)
      && (!cost.expiresAt || new Date(cost.expiresAt).getTime() > Date.now());
  }

  async function decide(orderId: string, action: 'APPROVE' | 'REJECT', costId?: string, externalConsent = false) {
    const bundle = details.value[orderId];
    if (deciding.value || !fresh.value || !bundle || isStopped(orderId)) return;
    const cost = costId ? bundle.costs.find(candidate => candidate.id === costId) : null;
    if (costId ? !cost || !canDecideCost(bundle, cost)
      || (action === 'APPROVE' && cost.items.some(item => item.partSource === 'external') && !externalConsent)
      : !canDecideOfficialQuotation(bundle.order)) return;
    // Rejecting a device's quotation stops the repair of that device: asked in a dialog first.
    if (!cost && action === 'REJECT') {
      rejectPrompt.value = { orderId, amountVnd: null, acknowledged: false };
      const prompt = rejectPrompt.value;
      // As on mobile: the fee this device's booking agreed to is read first, so the acknowledgement shows at once.
      // A failed read leaves it to the server's 422, as before.
      const amount = await agreedFeeOfBooking(bundle.order.bookingId);
      if (amount && rejectPrompt.value === prompt && !deciding.value) rejectPrompt.value = { ...prompt, amountVnd: amount, acknowledged: false };
      return;
    }
    await send(orderId, action, cost ?? null);
  }

  /** The dialog's confirm: refuses the quotation, with the fee acknowledgement once the server asked for it. */
  async function confirmReject() {
    const prompt = rejectPrompt.value;
    if (!prompt || deciding.value || (prompt.amountVnd && !prompt.acknowledged)) return;
    const bundle = details.value[prompt.orderId];
    if (!fresh.value || !bundle || isStopped(prompt.orderId) || !canDecideOfficialQuotation(bundle.order)) {
      rejectPrompt.value = null;
      return;
    }
    await send(prompt.orderId, 'REJECT', null, prompt.amountVnd ? prompt.acknowledged : false, prompt.reason?.trim());
  }

  function cancelReject() {
    if (!deciding.value) rejectPrompt.value = null;
  }

  async function agreedFeeOfBooking(bookingId: string | null | undefined): Promise<number | null> {
    if (!bookingId) return null;
    try {
      return agreedInspectionFeeAmount((await bookingsApi.getBooking(bookingId) as { inspectionFeeTerms?: unknown }).inspectionFeeTerms);
    } catch {
      return null;
    }
  }

  async function send(orderId: string, action: 'APPROVE' | 'REJECT', cost: AdditionalCostRecord | null, inspectionFeeAcknowledged = false, reason = '') {
    const bundle = details.value[orderId]!;
    deciding.value = true;
    const groupId = visitId();
    feedback.value = null;
    try {
      if (cost) await ordersApi.decideAdditionalCost(cost.id, action);
      else if (action === 'APPROVE') await ordersApi.approveQuotation(bundle.order.quotation!.id);
      else await ordersApi.rejectQuotation(bundle.order.quotation!.id, 'Khách từ chối báo giá',
        { ...(inspectionFeeAcknowledged ? { inspectionFeeAcknowledged: true } : {}), ...(reason ? { reason } : {}) });
      if (!cost && action === 'REJECT') rejectPrompt.value = null;
      fresh.value = false;
      if (groupId === visitId()) feedback.value = { orderId, error: false, text: action === 'APPROVE' ? 'Đã duyệt báo giá của máy này.' : 'Đã từ chối báo giá của máy này.' };
    } catch (error) {
      const fee = !cost && action === 'REJECT' ? inspectionFeeError(error) : null;
      // The amount comes with the 422; without it, the fee this device's booking froze (as on mobile),
      // so the customer is never left unable to refuse the quotation.
      const ackAmount = fee?.code === 'INSPECTION_FEE_ACK_REQUIRED'
        ? fee.amountVnd ?? await agreedFeeOfBooking(bundle.order.bookingId)
        : null;
      if (ackAmount && groupId === visitId()) {
        // The booking agreed to the inspection fee: the dialog stays open with the acknowledgement.
        rejectPrompt.value = { orderId, amountVnd: ackAmount, acknowledged: false, ...(reason ? { reason } : {}) };
      } else {
        if (!cost && action === 'REJECT') rejectPrompt.value = null;
        if (groupId === visitId()) feedback.value = { orderId, error: true, text: userFacingError(error, 'Chưa gửi được lựa chọn. Vui lòng kiểm tra lại rồi thử lại.') };
      }
    } finally {
      // A failed/ambiguous write also needs an authoritative read before retry.
      await refresh();
      deciding.value = false;
    }
  }

  return { details, fresh, deciding, feedback, rejectPrompt, invalidate, clear, read, publish, decide, confirmReject, cancelReject, canDecideCost };
}
