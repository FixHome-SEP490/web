import { beforeEach, describe, expect, it, vi } from 'vitest';

// L06 part 3: WalletSummary.securityReserveHeld is read strictly. Unknown is null, never 0; a real 0 stays 0.
const { apiClient } = vi.hoisted(() => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClient,
}));

import { walletApi } from '../src/api/wallet.api';

const TECH = '00000000-0000-4000-8000-0000000000a1';
const base = {
  id: 'wallet-1', technicianId: TECH, balance: 1200000, pendingWithdrawal: 0, processingWithdrawal: 0, minimumBalance: 200000,
  minimumWithdrawal: 50000, availableBalance: 1000000, withdrawableBalance: 700000, eligibleForJobs: true,
};
const envelope = (data: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data } });

// Both reads share the mapping: the technician's own wallet and the Service Manager's view of one.
const reads = [
  { name: 'getMyWallet', url: '/technician/wallet', read: () => walletApi.getMyWallet() },
  { name: 'getWalletDetail', url: `/service-manager/wallets/${TECH}`, read: () => walletApi.getWalletDetail(TECH) },
];

describe.each(reads)('walletApi.$name reads securityReserveHeld strictly', ({ url, read }) => {
  beforeEach(() => apiClient.get.mockReset());

  async function heldFrom(summary: Record<string, unknown>) {
    apiClient.get.mockResolvedValueOnce(envelope(summary));
    const wallet = await read();
    expect(apiClient.get).toHaveBeenCalledWith(url);
    return wallet;
  }

  it('keeps a real amount and a real 0', async () => {
    expect(await heldFrom({ ...base, securityReserveHeld: 300000 })).toEqual({ ...base, securityReserveHeld: 300000 });
    expect(await heldFrom({ ...base, securityReserveHeld: 0 })).toEqual({ ...base, securityReserveHeld: 0 });
  });

  it('turns a missing, negative, NaN or text amount into null, never 0, and leaves the rest as sent', async () => {
    for (const over of [{}, { securityReserveHeld: -1 }, { securityReserveHeld: Number.NaN }, { securityReserveHeld: '300000' },
      { securityReserveHeld: Number.POSITIVE_INFINITY }, { securityReserveHeld: null }]) {
      expect(await heldFrom({ ...base, ...over })).toEqual({ ...base, securityReserveHeld: null });
    }
  });
});

it('reads the live cooperation hold (FH-13) only when both amounts are usable', async () => {
  apiClient.get.mockResolvedValueOnce(envelope({ ...base, securityReserveHeld: 100000, securityHold: { heldVnd: 100000, withdrawableVnd: 900000 } }));
  expect((await walletApi.getMyWallet()).securityHold).toEqual({ heldVnd: 100000, withdrawableVnd: 900000 });
  for (const securityHold of [null, { heldVnd: 100000 }, { heldVnd: '1', withdrawableVnd: 2 }]) {
    apiClient.get.mockResolvedValueOnce(envelope({ ...base, securityHold }));
    expect(await walletApi.getMyWallet()).not.toHaveProperty('securityHold');
  }
});
