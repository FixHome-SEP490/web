import { describe, expect, it } from 'vitest';
import router from '../src/router';

// V5 smoke (static): the 16 SM pages of ROUTE_PARITY resolve to a real page the SM may open, with the deep links and
// old addresses the parity sheet keeps. No browser: each page's lazy component is imported, not rendered.
const PARITY: Array<[string, string]> = [
  ['01', '/console?tab=work'],
  ['02', '/console/support?tab=inbox'],
  ['03', '/console/orders?smode=phone'],
  ['04', '/console/matching?bucket=overdue'],
  ['05', '/console/checkin-faces'],
  ['06', '/console/service-areas'],
  ['07', '/console/admin/profile-reviews?technicianId=t-1'],
  ['08', '/console/technicians?tab=customers'],
  ['09', '/console/admin/skill-verifications'],
  ['10', '/console/office-visits'],
  ['11', '/console/directory/technicians?tab=cooperation&ctech=t-1&cepisode=e-1&creq=r-1'],
  ['12', '/console/directory/customers?personId=c-1'],
  ['13', '/console/warranty'],
  ['14', '/console/cancellations'],
  ['15', '/console/reputation'],
  ['16', '/console/wallets?payout=technicians'],
];

describe('V5 · 16 SM routes (static smoke)', () => {
  it.each(PARITY)('%s %s opens a page for the SM and its component loads', async (_id, path) => {
    const resolved = router.resolve(path);
    expect(resolved.name).not.toBe('not-found');
    const record = resolved.matched.at(-1)!;
    const roles = resolved.matched.flatMap((item) => (item.meta.roles as string[] | undefined) ?? []);
    if (roles.length) expect(roles).toContain('SERVICE_MANAGER');
    const component = record.components?.default as unknown;
    expect(component).toBeTruthy();
    if (typeof component === 'function') {
      const loaded = await (component as () => Promise<{ default?: unknown }>)();
      expect(loaded.default ?? loaded).toBeTruthy();
    }
  }, 30_000);

  it('keeps the old addresses: a case, a cash case, an order section, and /console/strikes', () => {
    expect(router.resolve('/console/support/7d0c1d0e-3f4a-4b5c-8d6e-0f1a2b3c4d5e').name).not.toBe('not-found');
    expect(router.resolve('/console/support/cash/7d0c1d0e-3f4a-4b5c-8d6e-0f1a2b3c4d5e').name).toBe('support-cash-detail');
    expect(router.resolve('/console/orders/order-1#order-support-title').name).not.toBe('not-found');
    expect(router.resolve('/console/warranty/w-1').name).not.toBe('not-found');
    const strikes = router.getRoutes().find((item) => item.path === '/console/strikes');
    expect(strikes?.redirect).toBe('/console/reputation');
  });
});
