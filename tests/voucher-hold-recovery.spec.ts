// NOT RUN: written with the hold-recovery fix and typechecked only; it has not been executed yet.
// A held checkout voucher must survive a reload/new tab/other device: the server's hold wins over the browser cache.
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import { routeLocationKey, routerKey } from 'vue-router';
import type { QueryClient } from '@tanstack/vue-query';
import VoucherCheckoutChooser from '../src/components/vouchers/VoucherCheckoutChooser.vue';
import apiClient from '../src/api/client';
import { fundedCheckoutApi } from '../src/api/funded-checkout.api';
import { useAuthStore } from '../src/stores/auth.store';
import { UserRole } from '../src/types';
import { queryKeys } from '../src/lib/query-keys';
import { recoverVoucherHold, VOUCHER_HOLD_ACTIVE_MESSAGE } from '../src/utils/voucher-hold-recovery';
import { createTestQueryClient, installQueryClient } from './support/query-client';

vi.mock('../src/api/client', () => ({ default: { get: vi.fn(), post: vi.fn() }, getHttpStatus: (error: { response?: { status?: number } }) => error?.response?.status, registerAuthSessionInvalidator: vi.fn(), registerTokenRefreshed: vi.fn() }));

const owner = 'customer-1';
const claimId = '22222222-2222-4222-8222-222222222222';
const scopeId = '33333333-3333-4333-8333-333333333333';
const reservationId = '55555555-5555-4555-8555-555555555555';
const firstAttempt = '44444444-4444-4444-8444-444444444444';
const newAttempt = '66666666-6666-4666-8666-666666666666';
const holdPath = `/vouchers/checkout/${scopeId}/hold`;

const walletClaim = {
  id: claimId, campaignId: 'campaign-1', status: 'CLAIMED', redeemedAt: null,
  policySnapshot: { discount: 'FIXED', value: 50000, capVnd: null, minimumVnd: 100000, categoryIds: [], serviceIds: [], components: ['LABOR', 'PARTS'] },
  campaign: { code: 'FIX50', name: 'Ưu đãi cá nhân', kind: 'PERSONAL', active: true, startsAt: '2026-01-01T00:00:00Z', endsAt: '2099-12-31T23:59:59Z' },
};
const preview = {
  scopeId, claimId, previewOnly: true, paymentAvailable: true, reason: null,
  originalGrossVnd: 250000, eligibleBaseVnd: 200000, fixHomeDiscountSubsidyVnd: 50000,
  customerDueVnd: 200000, reasonCodes: ['DISCOUNT_APPLIED'],
};
const reservation = (attemptId = firstAttempt) => ({
  id: reservationId, claimId, scopeId, attemptId, state: 'RESERVED',
  reservedAt: '2030-01-01T00:00:00.000Z', expiresAt: '2030-01-01T00:15:00.000Z',
});
const ok = (data: unknown, headers: Record<string, string> = {}) => ({ headers, data: { success: true, data } });
const holdActive = { response: { status: 409, data: { success: false, error: { code: 'VOUCHER_HOLD_ACTIVE', message: 'Đơn đang áp dụng ưu đãi.' } } } };

function signIn() {
  const auth = useAuthStore();
  auth.setAuth('test-session', { id: owner, role: UserRole.CUSTOMER } as Parameters<ReturnType<typeof useAuthStore>['setAuth']>[1]);
}

/** A fresh cache is what a reload, a new tab or another device starts with. */
function freshCache(): QueryClient {
  const client = createTestQueryClient();
  client.setQueryDefaults(queryKeys.voucherAttempts.all, { gcTime: Infinity });
  installQueryClient(client);
  return client;
}

function serve(hold: () => unknown) {
  vi.mocked(apiClient.get).mockImplementation(async (path: string) => {
    if (path === holdPath) return ok(hold());
    if (path === '/vouchers/wallet') return ok([walletClaim]);
    return ok(preview);
  });
}

function mountChooser(pinia: ReturnType<typeof createPinia>) {
  return mount(VoucherCheckoutChooser, {
    props: { scopeId },
    global: {
      plugins: [pinia],
      provide: {
        [routeLocationKey]: reactive({ path: '/app/orders/o', fullPath: '/app/orders/o', hash: '', query: {} }),
        [routerKey]: { replace: vi.fn() },
      },
      stubs: { RouterLink: { props: ['to'], template: '<a><slot /></a>' }, Teleport: true },
    },
  });
}

beforeEach(() => vi.clearAllMocks());

describe('GET /vouchers/checkout/:scopeId/hold contract', () => {
  it('returns the live hold with its server preview and response clock', async () => {
    vi.mocked(apiClient.get).mockResolvedValue(ok({ reservation: reservation(), preview }, { date: 'Tue, 01 Jan 2030 00:05:00 GMT' }) as never);
    const found = await fundedCheckoutApi.getHold(scopeId);
    expect(apiClient.get).toHaveBeenCalledWith(holdPath);
    expect(found?.reservation).toMatchObject({ ...reservation(), serverTimeAtResponse: '2030-01-01T00:05:00.000Z' });
    expect(found?.preview).toEqual(preview);
    // A newer backend also says what the booking guarantee took off.
    const withGuarantee = { ...preview, guaranteeAppliedVnd: 50000, amountDueVnd: 0 };
    vi.mocked(apiClient.get).mockResolvedValue(ok({ reservation: reservation(), preview: withGuarantee }) as never);
    expect((await fundedCheckoutApi.getHold(scopeId))?.preview).toEqual(withGuarantee);
  });

  it('returns null only when the server says there is no hold', async () => {
    vi.mocked(apiClient.get).mockResolvedValue(ok(null) as never);
    await expect(fundedCheckoutApi.getHold(scopeId)).resolves.toBeNull();
    vi.mocked(apiClient.get).mockResolvedValue({ data: { success: false, data: null } } as never);
    await expect(fundedCheckoutApi.getHold(scopeId)).rejects.toThrow();
  });

  it.each([
    ['another scope', { reservation: { ...reservation(), scopeId: claimId }, preview }],
    ['a non-live state', { reservation: { ...reservation(), state: 'REDEEMED' }, preview }],
    ['a hold longer than 15 minutes', { reservation: { ...reservation(), expiresAt: '2030-01-01T00:16:00.000Z' }, preview }],
    ['a preview for another voucher', { reservation: reservation(), preview: { ...preview, claimId: reservationId } }],
    ['a preview with internal fields', { reservation: reservation(), preview: { ...preview, fundingSourceId: 'x' } }],
  ])('rejects %s', async (_case, body) => {
    vi.mocked(apiClient.get).mockResolvedValue(ok(body) as never);
    await expect(fundedCheckoutApi.getHold(scopeId)).rejects.toThrow();
  });

  it('never calls the server for an invalid scope id', async () => {
    await expect(fundedCheckoutApi.getHold('order-1')).rejects.toThrow();
    expect(apiClient.get).not.toHaveBeenCalled();
  });
});

describe('apply answered with the existing hold of an earlier attempt', () => {
  it('adopts the server attempt id for the same claim and scope', async () => {
    vi.mocked(apiClient.post).mockResolvedValue(ok(reservation(firstAttempt)) as never);
    await expect(fundedCheckoutApi.reserve(claimId, scopeId, newAttempt)).resolves.toMatchObject({ id: reservationId, attemptId: firstAttempt, state: 'RESERVED' });
    expect(apiClient.post).toHaveBeenCalledWith('/vouchers/apply', { claimId, scopeId, attemptId: newAttempt });
  });

  it('keeps every other identity check', async () => {
    for (const body of [
      { ...reservation(firstAttempt), claimId: reservationId },
      { ...reservation(firstAttempt), scopeId: reservationId },
      { ...reservation(firstAttempt), state: 'REDEEMED' },
      { ...reservation('not-a-uuid') },
    ]) {
      vi.mocked(apiClient.post).mockResolvedValue(ok(body) as never);
      await expect(fundedCheckoutApi.reserve(claimId, scopeId, newAttempt)).rejects.not.toHaveProperty('receipt');
    }
    // Reconciling a known reservation replays its own attempt; another attempt id there is not trusted.
    vi.mocked(apiClient.post).mockResolvedValue(ok(reservation(firstAttempt)) as never);
    await expect(fundedCheckoutApi.reserve(claimId, scopeId, newAttempt, reservationId)).rejects.toThrow();
  });

  it('shows the adopted hold in the chooser and keeps its attempt id', async () => {
    const client = freshCache();
    const pinia = createPinia(); setActivePinia(pinia); signIn();
    serve(() => null);
    const uuid = vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(newAttempt);
    vi.mocked(apiClient.post).mockResolvedValue(ok(reservation(firstAttempt)) as never);
    const wrapper = mountChooser(pinia);
    try {
      await wrapper.get('[data-testid="open-voucher-chooser"]').trigger('click');
      await flushPromises();
      await wrapper.get('[data-testid="voucher-selection-option"]').trigger('click');
      await flushPromises();
      await wrapper.get('[data-testid="checkout-voucher-apply"]').trigger('click');
      await flushPromises();
      expect(wrapper.emitted('applied')?.[0]?.[0]).toMatchObject({ reservation: { id: reservationId, attemptId: firstAttempt } });
      expect(client.getQueryData(queryKeys.voucherAttempts.scope(owner, scopeId))).toMatchObject({ attemptId: firstAttempt, reservation: { id: reservationId } });
      expect(wrapper.text()).toContain('Đã giữ chỗ');
      expect(wrapper.find('[data-testid="checkout-voucher-apply-error"]').exists()).toBe(false);
    } finally { uuid.mockRestore(); wrapper.unmount(); }
  });
});

describe('a held voucher after a reload', () => {
  it('shows the server-held voucher although the cache is empty', async () => {
    const client = freshCache();
    const pinia = createPinia(); setActivePinia(pinia); signIn();
    serve(() => ({ reservation: reservation(), preview }));
    const wrapper = mountChooser(pinia);
    try {
      await flushPromises();
      expect(apiClient.get).toHaveBeenCalledWith(holdPath);
      expect(wrapper.emitted('applied')?.[0]?.[0]).toMatchObject({ reservation: { id: reservationId, attemptId: firstAttempt }, preview: { customerDueVnd: 200000 } });
      expect(wrapper.text()).toContain('Đã giữ chỗ');
      expect(wrapper.get('[data-testid="checkout-voucher-selected"]').text()).toContain('Ưu đãi cá nhân');
      expect(client.getQueryData(queryKeys.voucherAttempts.scope(owner, scopeId))).toMatchObject({ attemptId: firstAttempt });
      expect(apiClient.post).not.toHaveBeenCalled();
    } finally { wrapper.unmount(); }
  });
});

describe('409 VOUCHER_HOLD_ACTIVE on a payment without the voucher', () => {
  it('re-reads the hold, caches it and returns the mobile wording', async () => {
    const client = freshCache();
    serve(() => ({ reservation: reservation(), preview }));
    await expect(recoverVoucherHold(holdActive, client, owner, scopeId)).resolves.toBe(VOUCHER_HOLD_ACTIVE_MESSAGE);
    expect(apiClient.get).toHaveBeenCalledWith(holdPath);
    expect(client.getQueryData(queryKeys.voucherAttempts.scope(owner, scopeId))).toMatchObject({
      attemptId: firstAttempt, reservation: { id: reservationId }, preview: { claimId },
    });
  });

  it('leaves any other error to the page', async () => {
    const client = freshCache();
    await expect(recoverVoucherHold({ response: { status: 409, data: { error: { code: 'CONFLICT' } } } }, client, owner, scopeId)).resolves.toBeNull();
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it('puts the re-read hold into an open chooser', async () => {
    const client = freshCache();
    const pinia = createPinia(); setActivePinia(pinia); signIn();
    let held: unknown = null;
    serve(() => held);
    const wrapper = mountChooser(pinia);
    try {
      await flushPromises();
      expect(wrapper.emitted('applied')).toBeUndefined();
      held = { reservation: reservation(), preview };
      await recoverVoucherHold(holdActive, client, owner, scopeId);
      await flushPromises();
      expect(wrapper.emitted('applied')?.[0]?.[0]).toMatchObject({ reservation: { id: reservationId } });
      expect(wrapper.text()).toContain('Đã giữ chỗ');
    } finally { wrapper.unmount(); }
  });
});
