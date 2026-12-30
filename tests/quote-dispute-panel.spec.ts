import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/api/client')>()), default: { get, post } }));
import QuoteDisputePanel from '../src/components/console/QuoteDisputePanel.vue';
import { readGuaranteeReview, readQuoteDisputeDetail } from '../src/api/quote-dispute.api';
import { supportCasesApi } from '../src/api/support-cases.api';
import { SUPPORT_QUEUE_CASE_TYPES, supportCaseTypeLabels } from '../src/pages/console/support-cases.utils';

enableAutoUnmount(afterEach);
const id = (name: string) => `[data-testid="${name}"]`;
const pending = { id: 'g1', status: 'REVIEW_PENDING', amountVnd: 50000, technicianShareVnd: 45000, platformShareVnd: 5000 };
const raw = (extra: Record<string, unknown> = {}) => ({
  quotationId: 'q1', quotationNo: 'BG-1', orderClosed: true, laborTotal: 300000, partsTotal: 100000, grandTotal: 400000,
  items: [{ id: 'l1', name: 'Thay tụ', type: 'labor', quantity: 1, unitPrice: 300000, amount: 300000, reported: true }],
  customerReason: 'Giá cao hơn nơi khác', technicianReason: null, guarantee: pending, allowedDecisions: ['REASONABLE', 'UNREASONABLE'], ...extra,
});
const panel = (dispute: Record<string, unknown> | null, props: Record<string, unknown> = {}) => mount(QuoteDisputePanel, {
  props: { caseId: 'case-1', dispute: readQuoteDisputeDetail(dispute), review: null, canDecide: true, ...props },
  attachTo: document.body, global: { stubs: { teleport: true } },
});
const envelope = (data: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data } });
const flat = (value: string) => value.replace(/\s+/g, ' ');

beforeEach(() => { get.mockReset(); post.mockReset(); });

describe('SM · quotation dispute', () => {
  it('is a queue type with a Vietnamese label', () => {
    expect(SUPPORT_QUEUE_CASE_TYPES).toContain('quote_dispute');
    expect(supportCaseTypeLabels.quote_dispute).toBe('Tranh chấp báo giá');
  });

  it('reads the case with and without the new blocks', async () => {
    const row = { id: '11111111-1111-4111-8111-111111111111', caseType: 'quote_dispute', status: 'open', bookingId: null, serviceOrderId: 'order-1', reason: 'x', description: null, createdAt: '2026-12-24T01:00:00Z', updatedAt: '2026-12-24T01:00:00Z' };
    get.mockResolvedValueOnce(envelope({ ...row, quoteDispute: raw() }));
    expect((await supportCasesApi.getCase(row.id)).quoteDispute?.quotationNo).toBe('BG-1');
    get.mockResolvedValueOnce(envelope({ ...row, caseType: 'quality' }));
    const old = await supportCasesApi.getCase(row.id);
    expect(old).not.toHaveProperty('quoteDispute');
    expect(old).not.toHaveProperty('guaranteeReview');
  });

  it('needs a decision and a reason, states the money effect, and sends once', async () => {
    const w = panel(raw());
    expect(flat(w.text())).toContain('Bị báo cáo');
    await w.get(id('quote-dispute-form')).trigger('submit');
    expect(w.get(id('quote-decision-error')).text()).toBe('Chọn một kết luận.');
    await w.get(id('quote-decision-REASONABLE')).setValue(true);
    await w.get(id('quote-decision-reason')).setValue('ngắn');
    await w.get(id('quote-dispute-form')).trigger('submit');
    expect(w.get(id('quote-decision-error')).text()).toContain('10 đến 500');
    await w.get(id('quote-decision-reason')).setValue('Giá đúng bảng giá công bố');
    await w.get(id('quote-dispute-form')).trigger('submit');
    expect(post).not.toHaveBeenCalled();
    const dialog = w.get('[role="dialog"]');
    expect(flat(dialog.text())).toContain('Giữ lại 50.000 ₫: 45.000 ₫ cho kỹ thuật viên, 5.000 ₫ cho FixHome.');
    let answer!: (value: unknown) => void;
    post.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const confirm = dialog.findAll('button').find((b) => b.text() === 'Xác nhận kết luận')!.element as HTMLButtonElement;
    confirm.click();
    confirm.click();
    await flushPromises();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/support/cases/case-1/quote-dispute/decision', { requestId: expect.any(String), decision: 'REASONABLE', reason: 'Giá đúng bảng giá công bố' });
    answer({ data: {} });
    await flushPromises();
    expect(w.emitted('done')).toHaveLength(1);
  });

  it('says what each decision does to an open order', () => {
    const text = flat(panel(raw({ orderClosed: false, guarantee: { ...pending, status: 'HELD' }, allowedDecisions: ['REASONABLE', 'UNREASONABLE', 'REQUEST_REVISION'] })).text());
    expect(text).toContain('khách được duyệt hoặc từ chối báo giá. Chưa có khoản tiền nào thay đổi.');
    expect(text).toContain('Trả đủ 50.000 ₫ đảm bảo về ví khách. Đơn sẽ đóng, khách không mất phí và không bị tính lỗi.');
    expect(text).toContain('Khoản đảm bảo 50.000 ₫ vẫn được giữ.');
  });

  it('a refused device of a visit still going on: the conclusion is recorded, no money moves', () => {
    const text = flat(panel(raw({ orderClosed: true, guarantee: { ...pending, status: 'HELD' } })).text());
    expect(text.match(/Chỉ ghi nhận kết luận\. Khoản đảm bảo 50\.000 ₫ vẫn được giữ đến khi cả lượt xong/g)).toHaveLength(2);
    expect(text).not.toContain('Giữ lại 50.000 ₫');
    expect(text).not.toContain('Trả đủ 50.000 ₫');
    // An open order may be one device of a visit too: the refund is said to wait for the visit.
    expect(flat(panel(raw({ orderClosed: false, guarantee: { ...pending, status: 'HELD' } })).text())).toContain('khoản đảm bảo chỉ được trả khi cả lượt xong');
    expect(flat(panel(raw({ orderClosed: false, guarantee: null })).text())).not.toContain('cả lượt');
  });

  it('works without a guarantee and shows no share', () => {
    const text = flat(panel(raw({ guarantee: null })).text());
    expect(text).toContain('Đơn này không có khoản đảm bảo.');
    expect(text).toContain('Không có khoản tiền nào thay đổi.');
    expect(text).not.toContain('90%');
  });

  it('bug 470: a held guarantee shows the split agreed at booking from the server, never a fixed 90/10', () => {
    const held = { id: 'g2', status: 'HELD', amountVnd: 50000, technicianShareVnd: 0, platformShareVnd: 0, retainSplit: { technicianShareBps: 8000, technicianShareVnd: 40000, platformShareVnd: 10000 } };
    const text = flat(panel(null, { review: readGuaranteeReview({ guarantee: held, allowedDecisions: ['RELEASE', 'RETAIN'] }) }).text());
    expect(text).toContain('Giữ lại 50.000 ₫: 40.000 ₫ cho kỹ thuật viên, 10.000 ₫ cho FixHome.');
    // An older server without the split: no invented percentage.
    const old = flat(panel(null, { review: readGuaranteeReview({ guarantee: { ...held, retainSplit: undefined }, allowedDecisions: ['RELEASE', 'RETAIN'] }) }).text());
    expect(old).toContain('Giữ lại 50.000 ₫: chia cho kỹ thuật viên và FixHome theo tỷ lệ đã chốt lúc đặt lịch.');
    expect(old).not.toContain('90%');
    // A split that does not add up to the guarantee is not shown.
    const broken = flat(panel(null, { review: readGuaranteeReview({ guarantee: { ...held, retainSplit: { technicianShareBps: 9000, technicianShareVnd: 45000, platformShareVnd: 1 } }, allowedDecisions: ['RETAIN'] }) }).text());
    expect(broken).not.toContain('45.000 ₫ cho kỹ thuật viên');
  });

  it('shows a late cancellation through the same panel', () => {
    const w = panel(null, { review: readGuaranteeReview({ guarantee: pending, allowedDecisions: ['RELEASE', 'RETAIN'] }) });
    expect(w.find(id('quote-decision-RELEASE')).exists()).toBe(true);
    expect(w.find(id('quote-decision-RETAIN')).exists()).toBe(true);
    expect(w.find(id('quote-dispute-items')).exists()).toBe(false);
  });

  it('only the manager in charge decides; an unreadable guarantee locks the form', () => {
    expect(panel(raw(), { canDecide: false }).find(id('quote-dispute-form')).exists()).toBe(false);
    const w = panel(raw({ guarantee: { ...pending, status: 'NEW' } }));
    expect(w.get(id('quote-decision-submit')).attributes('disabled')).toBeDefined();
    expect(w.text()).toContain('Chưa xác nhận khoản đảm bảo');
  });

  it('a changed case is reported, a lost answer keeps the same request id', async () => {
    const w = panel(raw());
    await w.get(id('quote-decision-UNREASONABLE')).setValue(true);
    await w.get(id('quote-decision-reason')).setValue('Giá cao hơn bảng giá');
    const send = async () => {
      await w.get(id('quote-dispute-form')).trigger('submit');
      await w.get('[role="dialog"]').findAll('button').find((b) => b.text() === 'Xác nhận kết luận')!.trigger('click');
      await flushPromises();
    };
    post.mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce({ response: { status: 409, data: {} } });
    await send();
    expect(w.get(id('quote-decision-error')).text()).toContain('không ghi hai lần');
    await send();
    expect(post.mock.calls[1][1].requestId).toBe(post.mock.calls[0][1].requestId);
    expect(w.emitted('conflict')).toHaveLength(1);
  });
});
