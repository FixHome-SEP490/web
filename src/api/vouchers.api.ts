import apiClient from './client';

export type VoucherKind = 'GENERAL' | 'PERSONAL';
export interface VoucherPolicy {
  discount: 'PERCENT' | 'FIXED';
  value: number;
  capVnd: number | null;
  minimumVnd: number;
  categoryIds: string[];
  serviceIds: string[];
  components: ['LABOR', 'PARTS'];
}
export type VoucherCampaignLifecycle = 'DRAFT' | 'PUBLISHED' | 'PAUSED' | 'ARCHIVED';
export interface VoucherCampaign {
  id: string;
  code: string;
  name: string;
  kind: VoucherKind;
  policy: VoucherPolicy;
  startsAt: string;
  endsAt: string;
  active: boolean;
  quota: number;
  redeemed: number;
  /** BUG 62: how many times one customer may use a general voucher (1 = once). */
  perCustomerLimit?: number;
  status?: VoucherCampaignLifecycle;
  version?: number;
  publishedAt?: string | null;
}
export interface VoucherClaim {
  id: string;
  campaignId: string;
  status: 'CLAIMED' | 'REDEEMED';
  redeemedAt: string | null;
  policySnapshot: VoucherPolicy;
  campaign: Pick<VoucherCampaign, 'code' | 'name' | 'kind' | 'startsAt' | 'endsAt' | 'active'>;
}
export interface GeneralVoucher {
  id: string;
  code: string;
  name: string;
  startsAt: string;
  endsAt: string;
  policy: VoucherPolicy;
}
export interface CreateVoucherCampaign {
  code: string;
  name: string;
  kind: VoucherKind;
  discount: VoucherPolicy['discount'];
  value: number;
  capVnd: number | null;
  minimumVnd: number;
  categoryIds: string[];
  serviceIds: string[];
  startsAt: string;
  endsAt: string;
  quota: number;
  perCustomerLimit?: number;
}
export type VoucherCampaignEdit = CreateVoucherCampaign & { version: number; commandId: string };
export type VoucherCampaignTransition = { version: number; commandId: string; status: 'PUBLISHED' | 'PAUSED' | 'ARCHIVED' };
export interface VoucherCheckoutPreview {
  scopeId: string;
  claimId: string;
  previewOnly: true;
  paymentAvailable: boolean;
  reason?: string | null;
  originalGrossVnd: number;
  eligibleBaseVnd: number;
  fixHomeDiscountSubsidyVnd: number;
  customerDueVnd: number;
  /** Booking guarantee taken off after the voucher, and what is then left; an older backend sends neither. */
  guaranteeAppliedVnd?: number;
  amountDueVnd?: number;
  reasonCodes: string[];
}

/** A voucher Admin granted to one customer (PO 08/12/2026). */
export type VoucherGrantState = 'UNUSED' | 'USED' | 'EXPIRED';
export interface VoucherGrant {
  id: string;
  grantedAt: string;
  usedAt: string | null;
  state: VoucherGrantState;
  /** The customer is paying with it now, so it cannot be deleted yet. */
  holding: boolean;
  campaign: {
    id: string; code: string; name: string;
    discount: VoucherPolicy['discount']; value: number; capVnd: number | null; minimumVnd: number;
    endsAt: string; status: VoucherCampaignLifecycle;
  };
  customer: { id: string; fullName: string; email: string | null; phoneNumber: string | null };
}
export interface VoucherGrantPage {
  data: VoucherGrant[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}
export interface VoucherGrantQuery {
  search?: string;
  campaignId?: string;
  status?: 'UNUSED' | 'USED';
  page?: number;
  limit?: number;
}
export interface VoucherGrantBatchResult {
  granted: { customerId: string; claimId: string }[];
  skipped: { customerId: string; reason: 'NOT_ELIGIBLE' | 'ALREADY_GRANTED' }[];
}
function invalid(): never { throw new Error('Thông tin ưu đãi chưa đầy đủ. Vui lòng thử lại.'); }
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function integer(value: unknown, minimum = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= 2147483647;
}
function vndAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(v => typeof v === 'string');
}
function date(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}
function policy(value: unknown): value is VoucherPolicy {
  return record(value) && ['PERCENT', 'FIXED'].includes(String(value.discount))
    && integer(value.value, 1) && (value.discount !== 'PERCENT' || value.value <= 100)
    && (value.capVnd === null || integer(value.capVnd, 1)) && integer(value.minimumVnd)
    && strings(value.categoryIds) && strings(value.serviceIds)
    && Array.isArray(value.components) && value.components.length === 2
    && value.components[0] === 'LABOR' && value.components[1] === 'PARTS';
}
function campaignInfo(value: unknown): value is VoucherClaim['campaign'] {
  return record(value) && typeof value.code === 'string' && typeof value.name === 'string'
    && ['GENERAL', 'PERSONAL'].includes(String(value.kind)) && typeof value.active === 'boolean'
    && date(value.startsAt) && date(value.endsAt);
}
function campaign(value: unknown): value is VoucherCampaign {
  return record(value) && typeof value.id === 'string' && policy(value.policy)
    && integer(value.quota, 1) && integer(value.redeemed) && value.redeemed <= value.quota
    && (value.status === undefined || ['DRAFT', 'PUBLISHED', 'PAUSED', 'ARCHIVED'].includes(String(value.status)))
    && (value.version === undefined || integer(value.version, 1))
    && (value.publishedAt === undefined || value.publishedAt === null || date(value.publishedAt))
    && campaignInfo(value);
}
function general(value: unknown): value is GeneralVoucher {
  return record(value) && typeof value.id === 'string' && typeof value.code === 'string'
    && typeof value.name === 'string' && date(value.startsAt) && date(value.endsAt) && policy(value.policy);
}
function claim(value: unknown): value is VoucherClaim {
  return record(value) && typeof value.id === 'string' && typeof value.campaignId === 'string'
    && ['CLAIMED', 'REDEEMED'].includes(String(value.status))
    && (value.status === 'CLAIMED' ? value.redeemedAt === null : date(value.redeemedAt))
    && policy(value.policySnapshot) && campaignInfo(value.campaign);
}
function unwrap<T>(payload: unknown, valid: (value: unknown) => value is T): T {
  if (!record(payload) || payload.success !== true || !valid(payload.data)) invalid();
  return payload.data;
}
function list<T>(valid: (value: unknown) => value is T) {
  return (value: unknown): value is T[] => Array.isArray(value) && value.every(valid);
}
function checkoutPreview(value: unknown): value is VoucherCheckoutPreview {
  const publicFields = [
    'scopeId', 'claimId', 'previewOnly', 'paymentAvailable', 'reason', 'originalGrossVnd',
    'eligibleBaseVnd', 'fixHomeDiscountSubsidyVnd', 'customerDueVnd', 'guaranteeAppliedVnd', 'amountDueVnd', 'reasonCodes',
  ];
  const requiredFields = publicFields.filter((field) => !['reason', 'guaranteeAppliedVnd', 'amountDueVnd'].includes(field));
  return record(value) && Object.keys(value).every((field) => publicFields.includes(field))
    && requiredFields.every((field) => Object.hasOwn(value, field))
    && typeof value.scopeId === 'string' && typeof value.claimId === 'string'
    && value.previewOnly === true && typeof value.paymentAvailable === 'boolean'
    && (value.reason === undefined || value.reason === null || typeof value.reason === 'string')
    && vndAmount(value.originalGrossVnd) && vndAmount(value.eligibleBaseVnd)
    && vndAmount(value.fixHomeDiscountSubsidyVnd) && vndAmount(value.customerDueVnd)
    && (value.guaranteeAppliedVnd === undefined || vndAmount(value.guaranteeAppliedVnd))
    && (value.amountDueVnd === undefined || vndAmount(value.amountDueVnd))
    && strings(value.reasonCodes);
}

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}
function grant(value: unknown): value is VoucherGrant {
  if (!record(value) || !record(value.campaign) || !record(value.customer)) return false;
  const c = value.campaign, u = value.customer;
  return typeof value.id === 'string' && date(value.grantedAt)
    && (value.usedAt === null || date(value.usedAt))
    && ['UNUSED', 'USED', 'EXPIRED'].includes(String(value.state)) && typeof value.holding === 'boolean'
    && typeof c.id === 'string' && typeof c.code === 'string' && typeof c.name === 'string'
    && ['PERCENT', 'FIXED'].includes(String(c.discount)) && integer(c.value, 1)
    && (c.capVnd === null || integer(c.capVnd, 1)) && integer(c.minimumVnd) && date(c.endsAt)
    && ['DRAFT', 'PUBLISHED', 'PAUSED', 'ARCHIVED'].includes(String(c.status))
    && typeof u.id === 'string' && typeof u.fullName === 'string' && nullableString(u.email) && nullableString(u.phoneNumber);
}
function grantPage(payload: unknown): VoucherGrantPage {
  if (!record(payload) || payload.success !== true || !list(grant)(payload.data) || !record(payload.meta)) invalid();
  const meta = payload.meta;
  if (!integer(meta.page, 1) || !integer(meta.limit, 1) || !integer(meta.total) || !integer(meta.totalPages)) invalid();
  return { data: payload.data, meta: { page: meta.page, limit: meta.limit, total: meta.total, totalPages: meta.totalPages } };
}
function grantBatch(value: unknown): value is VoucherGrantBatchResult {
  return record(value) && Array.isArray(value.granted) && Array.isArray(value.skipped)
    && value.granted.every(row => record(row) && typeof row.customerId === 'string' && typeof row.claimId === 'string')
    && value.skipped.every(row => record(row) && typeof row.customerId === 'string'
      && ['NOT_ELIGIBLE', 'ALREADY_GRANTED'].includes(String(row.reason)));
}
// JWT, refresh and safe transport errors remain owned by the shared Axios client.
export const vouchersApi = {
  async general(): Promise<GeneralVoucher[]> {
    return unwrap((await apiClient.get<unknown>('/vouchers/general')).data, list(general));
  },
  async wallet(): Promise<VoucherClaim[]> {
    return unwrap((await apiClient.get<unknown>('/vouchers/wallet')).data, list(claim));
  },
  async checkoutPreview(claimId: string, scopeId: string): Promise<VoucherCheckoutPreview> {
    if (!claimId || !scopeId) invalid();
    const result = unwrap((await apiClient.get<unknown>(`/vouchers/checkout-preview/${encodeURIComponent(claimId)}/${encodeURIComponent(scopeId)}`)).data, checkoutPreview);
    if (result.claimId !== claimId || result.scopeId !== scopeId) invalid();
    return result;
  },
  async claim(code: string): Promise<VoucherClaim> {
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,40}$/.test(normalized)) throw new Error('Mã ưu đãi cần 3–40 ký tự chữ, số, dấu gạch ngang hoặc gạch dưới.');
    return unwrap((await apiClient.post<unknown>('/vouchers/claim', { code: normalized })).data, claim);
  },
  async campaigns(): Promise<VoucherCampaign[]> {
    return unwrap((await apiClient.get<unknown>('/vouchers/campaigns')).data, list(campaign));
  },
  async create(input: CreateVoucherCampaign & { commandId?: string }): Promise<VoucherCampaign> {
    // Explicit DTO allowlist: UI flags, counters and financial values are never sent.
    const { code, name, kind, discount, value, capVnd, minimumVnd, categoryIds, serviceIds, startsAt, endsAt, quota, perCustomerLimit, commandId } = input;
    return unwrap((await apiClient.post<unknown>('/vouchers/campaigns', {
      code, name, kind, discount, value, capVnd, minimumVnd, categoryIds, serviceIds, startsAt, endsAt, quota, perCustomerLimit,
      ...(commandId ? { commandId } : {}),
    })).data, campaign);
  },
  async updateCampaign(id: string, input: VoucherCampaignEdit): Promise<VoucherCampaign> {
    const { code, name, kind, discount, value, capVnd, minimumVnd, categoryIds, serviceIds, startsAt, endsAt, quota, perCustomerLimit, version, commandId } = input;
    const updated = unwrap((await apiClient.patch<unknown>(`/vouchers/campaigns/${encodeURIComponent(id)}`, {
      code, name, kind, discount, value, capVnd, minimumVnd, categoryIds, serviceIds, startsAt, endsAt, quota, perCustomerLimit, version, commandId,
    })).data, campaign);
    if (updated.id !== id || updated.status !== 'DRAFT') invalid();
    return updated;
  },
  async transitionCampaign(id: string, input: VoucherCampaignTransition): Promise<VoucherCampaign> {
    const updated = unwrap((await apiClient.patch<unknown>(`/vouchers/campaigns/${encodeURIComponent(id)}/lifecycle`, input)).data, campaign);
    if (updated.id !== id) invalid();
    return updated;
  },
  async setActive(id: string, active: boolean): Promise<VoucherCampaign> {
    const result = unwrap((await apiClient.patch<unknown>(`/vouchers/campaigns/${encodeURIComponent(id)}/status`, { active })).data, campaign);
    if (result.id !== id || result.active !== active) invalid();
    return result;
  },
  async grant(campaignId: string, input: { customerId: string; grantId: string }): Promise<VoucherClaim> {
    const result = unwrap((await apiClient.post<unknown>(`/vouchers/campaigns/${encodeURIComponent(campaignId)}/grants`, {
      customerId: input.customerId, grantId: input.grantId,
    })).data, claim);
    if (result.campaignId !== campaignId || result.campaign.kind !== 'PERSONAL') invalid();
    return result;
  },
  /** One PERSONAL campaign to the customers Admin picked; each item keeps its grant ID so a retry cannot grant twice. */
  async grantMany(campaignId: string, grants: { customerId: string; grantId: string }[]): Promise<VoucherGrantBatchResult> {
    return unwrap((await apiClient.post<unknown>(`/vouchers/campaigns/${encodeURIComponent(campaignId)}/grants/batch`, {
      grants: grants.map(({ customerId, grantId }) => ({ customerId, grantId })),
    })).data, grantBatch);
  },
  async grants(query: VoucherGrantQuery = {}): Promise<VoucherGrantPage> {
    const params: Record<string, string | number> = { page: query.page ?? 1, limit: query.limit ?? 20 };
    const search = query.search?.trim();
    if (search) params.search = search;
    if (query.campaignId) params.campaignId = query.campaignId;
    if (query.status) params.status = query.status;
    return grantPage((await apiClient.get<unknown>('/vouchers/grants', { params })).data);
  },
  async revokeGrant(id: string): Promise<void> {
    const result = unwrap((await apiClient.delete<unknown>(`/vouchers/grants/${encodeURIComponent(id)}`)).data,
      (value: unknown): value is { id: string; revoked: true } => record(value) && value.id === id && value.revoked === true);
    if (!result) invalid();
  },
  /** Takes the campaign off the list: archived, customers can no longer save or use it; paid orders stay as they are. */
  async deleteCampaign(id: string): Promise<void> {
    const result = unwrap((await apiClient.delete<unknown>(`/vouchers/campaigns/${encodeURIComponent(id)}`)).data,
      (value: unknown): value is { id: string; deleted: true } => record(value) && value.id === id && value.deleted === true);
    if (!result) invalid();
  },
};
