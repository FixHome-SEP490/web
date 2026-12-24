import { beforeEach, describe, expect, it, vi } from 'vitest';

// Optional booking guarantee (PO 24/12/2026): readers never invent a held amount, and an older backend changes nothing.
const client = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/api/client')>()), default: client }));

import {
  guaranteeError, guaranteeSummary, invoiceGuaranteeLines, readGuarantee, readGuaranteePolicy, readQuoteDeclined, readQuoteDispute,
  readTechnicianGuarantee, technicianGuaranteeText,
} from '../src/utils/guarantee';
import { canDecideOfficialQuotation, canReportQuotation, rejectGuaranteeText } from '../src/utils/quotation-decision';
import { readCancelPreview } from '../src/api/cancel-preview.api';
import { bookingsApi } from '../src/api/bookings.api';
import { ordersApi } from '../src/api/orders.api';
import { customerWalletApi, isIncomingWalletTransaction } from '../src/api/customer-wallet.api';
import { readQuoteDisputeDetail } from '../src/api/quote-dispute.api';
import { formatWalletTxType } from '../src/utils/formatters';
import { getNotificationCategory, type NotificationItem } from '../src/api/notifications.api';
import { guaranteeReturnPath, rememberGuaranteeReturn } from '../src/utils/guarantee-return';

const flat = (text: string) => text.replace(/\s/g, ' ');
const view = (extra: Record<string, unknown> = {}) => ({ id: 'g1', status: 'HELD', amountVnd: 50000, appliedVnd: 0, releasedVnd: 0, retainedVnd: 0, supportCaseId: null, ...extra });

beforeEach(() => { client.get.mockReset(); client.post.mockReset(); window.sessionStorage.clear(); });

describe('guarantee readers', () => {
  it('reads a policy only when complete', () => {
    const raw = { offered: true, amountVnd: 50000, policyVersion: 'G1', availableBalanceVnd: 20000, shortfallVnd: 30000, minTopUpVnd: 30000 };
    expect(readGuaranteePolicy(raw)).toEqual(raw);
    expect(readGuaranteePolicy({ ...raw, policyVersion: '' })).toBeNull();
    expect(readGuaranteePolicy({ ...raw, availableBalanceVnd: undefined })).toBeNull();
    expect(readGuaranteePolicy({ offered: false })?.offered).toBe(false);
    expect(readGuaranteePolicy(undefined)).toBeNull();
  });

  it('tells "not sent" from "no guarantee", and an unknown status is never "held"', () => {
    expect(readGuarantee(undefined)).toBeUndefined();
    expect(readGuarantee(null)).toBeNull();
    expect(readGuarantee(view())!.status).toBe('HELD');
    for (const odd of [view({ status: 'FROZEN' }), view({ amountVnd: undefined })]) {
      const text = guaranteeSummary(readGuarantee(odd)!).title;
      expect(text).toBe('Chưa xác nhận khoản đảm bảo');
      expect(text).not.toMatch(/đã giữ/i);
    }
  });

  it('gives the technician NONE, HELD with an amount, or UNKNOWN', () => {
    expect(readTechnicianGuarantee({})).toBeNull();
    expect(readTechnicianGuarantee({ guaranteeStatus: 'NONE' })!.status).toBe('NONE');
    expect(readTechnicianGuarantee({ guaranteeStatus: 'HELD' })!.status).toBe('UNKNOWN');
    expect(readTechnicianGuarantee({ guaranteeStatus: 'SOMETHING' })!.status).toBe('UNKNOWN');
    const held = readTechnicianGuarantee({ guaranteeStatus: 'HELD', guaranteeAmountVnd: 50000 })!;
    expect(flat(technicianGuaranteeText(held))).toBe('Đã có đảm bảo 50.000 ₫');
    expect(flat(technicianGuaranteeText(held, true))).toBe('Đã giữ 50.000 ₫ đảm bảo');
    expect(technicianGuaranteeText({ status: 'NONE', amountVnd: null })).toBe('Khách thanh toán sau • Chưa có khoản đảm bảo');
  });

  it('reads invoice amounts only when a guarantee was applied', () => {
    expect(invoiceGuaranteeLines({ grandTotal: 1 })).toBeNull();
    expect(invoiceGuaranteeLines({ guaranteeAppliedVnd: 0, amountDueVnd: 100 })).toBeNull();
    expect(invoiceGuaranteeLines({ guaranteeAppliedVnd: 50000 })).toBeNull();
    expect(invoiceGuaranteeLines({ guaranteeAppliedVnd: 50000, amountDueVnd: 0 })).toEqual({ applied: 50000, due: 0 });
  });

  it('reads the three booking refusals and no other error', () => {
    const error = (code: string, details = {}) => ({ response: { data: { error: { code, details } } } });
    expect(guaranteeError(error('GUARANTEE_INSUFFICIENT_BALANCE', { availableVnd: 1, shortfallVnd: 2 }))).toMatchObject({ availableVnd: 1, shortfallVnd: 2 });
    expect(guaranteeError(error('GUARANTEE_NOT_OFFERED'))?.code).toBe('GUARANTEE_NOT_OFFERED');
    expect(guaranteeError(error('OTHER'))).toBeNull();
    expect(guaranteeError(new Error('x'))).toBeNull();
  });

  it('blocks the decision only while a report is open', () => {
    const order = (dispute?: unknown) => ({ status: 'EN_ROUTE', quotation: { id: 'q1', status: 'SENT', ...(dispute === undefined ? {} : { dispute }) } });
    expect(canDecideOfficialQuotation(order())).toBe(true);
    expect(canDecideOfficialQuotation(order(null))).toBe(true);
    expect(canDecideOfficialQuotation(order({ status: 'OPEN' }))).toBe(false);
    expect(canDecideOfficialQuotation(order({ status: 'REASONABLE' }))).toBe(true);
    expect(readQuoteDispute({ status: 'WEIRD' })!.status).toBe('UNKNOWN');
    // Reporting needs a backend that knows the field.
    expect(canReportQuotation(order().quotation)).toBe(false);
    expect(canReportQuotation(order(null).quotation)).toBe(true);
    expect(rejectGuaranteeText(undefined, null)).toBe('');
    expect(rejectGuaranteeText(view(), null)).toContain('chưa tự động bị thu');
    expect(rejectGuaranteeText(view(), { dispute: { status: 'REASONABLE' } })).toContain('sẽ được giữ lại');
  });

  it('keeps a path back to the booking only inside the customer app', () => {
    rememberGuaranteeReturn('https://evil.example');
    rememberGuaranteeReturn('//evil.example/app');
    expect(guaranteeReturnPath()).toBeNull();
    rememberGuaranteeReturn('/app/bookings/new?resumeDraft=1');
    expect(guaranteeReturnPath()).toBe('/app/bookings/new?resumeDraft=1');
  });
});

describe('guarantee in API answers', () => {
  it('invitation: status and contactAvailable only as sent', async () => {
    const booking = { id: 'b1', quantity: 1 };
    const raw = { id: 'i', bookingId: 'b1', priorityOrder: 1, status: 'pending', invitedAt: 'x', expiresAt: 'y', booking };
    client.get.mockResolvedValue({ data: { data: [raw, { ...raw, guaranteeStatus: 'HELD', guaranteeAmountVnd: 50000, contactAvailable: true }, { ...raw, guaranteeStatus: 'NONE', contactAvailable: false }] } });
    const [old, held, none] = await bookingsApi.getMyInvitations();
    expect(old).not.toHaveProperty('guarantee');
    expect(old).not.toHaveProperty('contactAvailable');
    expect(held).toMatchObject({ guarantee: { status: 'HELD', amountVnd: 50000 }, contactAvailable: true });
    expect(none).not.toHaveProperty('contactAvailable');
  });

  it('refusing a quote sends only a reason the customer typed', async () => {
    client.post.mockResolvedValue({ data: { data: {} } });
    await ordersApi.rejectQuotation('q', 'Nhãn của trang');
    expect(client.post).toHaveBeenLastCalledWith('/quotations/q/decision', { action: 'REJECT' });
    await ordersApi.rejectQuotation('q', 'Nhãn của trang', { reason: '  Giá cao ' });
    expect(client.post).toHaveBeenLastCalledWith('/quotations/q/decision', { action: 'REJECT', reason: 'Giá cao' });
  });

  it('a closed order keeps only the safe refusal block for the technician', async () => {
    client.get.mockResolvedValue({ data: { data: { id: 'o1', code: 'FH', status: 'cancelled', createdAt: 'x', historical: true, customerPhone: '0900000000',
      quoteDeclined: { quotationId: 'q1', declinedAt: null, reason: 'Giá cao', acknowledgedAt: null, canReport: true, supportCaseId: null, customerPhone: '0900000000' } } } });
    const order = await ordersApi.getTechnicianOrder('o1');
    expect(order.quoteDeclined).toEqual({ quotationId: 'q1', declinedAt: null, reason: 'Giá cao', acknowledgedAt: null, canReport: true, supportCaseId: null });
    expect(JSON.stringify(order)).not.toContain('0900000000');
    expect(readQuoteDeclined(null)).toBeNull();
  });

  it('cancel preview: an outcome it does not know reads as a review', () => {
    const raw = { allowed: true, previewToken: 'a'.repeat(64) };
    expect(readCancelPreview(raw)).not.toHaveProperty('guarantee');
    expect(readCancelPreview({ ...raw, guarantee: null })).not.toHaveProperty('guarantee');
    expect(readCancelPreview({ ...raw, guarantee: { amountVnd: 50000, outcome: 'RELEASE' } })!.guarantee!.outcome).toBe('RELEASE');
    expect(readCancelPreview({ ...raw, guarantee: { amountVnd: 50000, outcome: 'NEW' } })!.guarantee!.outcome).toBe('REVIEW');
  });

  it('wallet: held money and the ledger types', async () => {
    client.get.mockResolvedValueOnce({ data: { data: { balance: 1, transactions: [] } } });
    expect(await customerWalletApi.summary()).not.toHaveProperty('heldVnd');
    client.get.mockResolvedValueOnce({ data: { data: { balance: 1, heldVnd: 50000, transactions: [] } } });
    expect((await customerWalletApi.summary()).heldVnd).toBe(50000);
    expect(isIncomingWalletTransaction({ type: 'guarantee_hold' })).toBe(false);
    expect(isIncomingWalletTransaction({ type: 'guarantee_release' })).toBe(true);
    expect(formatWalletTxType('guarantee_compensation').isCredit).toBe(true);
  });

  it('notices are named by type, not guessed from the title', () => {
    const label = (type: string) => getNotificationCategory({ type, title: 'Thợ đã báo giá, đơn đã hủy', message: '' } as NotificationItem).eventLabel;
    expect(label('QUOTE_DISPUTE_OPENED')).toBe('Xem xét báo giá');
    expect(label('QUOTE_DISPUTE_DECIDED')).toBe('Kết luận báo giá');
    expect(label('GUARANTEE_RELEASED')).toBe('Trả khoản đảm bảo');
    expect(label('GUARANTEE_RETAINED')).toBe('Giữ lại khoản đảm bảo');
    expect(label('GUARANTEE_APPLIED')).toBe('Trừ đảm bảo vào hóa đơn');
  });

  it('SM detail: drops a decision this screen cannot explain', () => {
    expect(readQuoteDisputeDetail({ quotationId: 'q1', items: [], allowedDecisions: ['REASONABLE', 'BURN'] })!.allowedDecisions).toEqual(['REASONABLE']);
    expect(readQuoteDisputeDetail(null)).toBeNull();
  });
});
