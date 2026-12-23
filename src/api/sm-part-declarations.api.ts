import apiClient, { staffKycRequestConfig, type StaffKycRequestScope } from './client';

export type PartDeclarationSource = 'technician_bought' | 'customer_supplied';
export type PartDeclarationStatus = 'declared' | 'approved' | 'installed' | 'not_used';
export type OldPartDisposition = 'customer_kept' | 'technician_took';
export type PartMissing = 'PART_OLD_PHOTO' | 'OLD_PART_DISPOSITION' | 'PART_NEW_PHOTO' | 'SERIAL' | 'PART_INSTALLED_PHOTO' | 'PART_RECEIPT_PHOTO' | 'RECEIPT_AMOUNT';
export type PartEvidenceGroup = 'partOld' | 'partNew' | 'partInstalled' | 'partReceipt';

export interface PartEvidenceView {
  id: string;
  type: string;
  mediaUrl: string;
  capturedAt: string | null;
  createdAt: string;
}

export interface PartDeclarationView {
  id: string;
  serviceOrderId: string;
  quotationId: string | null;
  additionalCostRequestId: string | null;
  name: string;
  brandModel: string | null;
  quantity: number;
  source: PartDeclarationSource;
  referencePriceVnd: number;
  note: string | null;
  /** Days the technician promised for the part (0 = none, null = not recorded); evidence only, FixHome warrants labour. */
  warrantyDays: number | null;
  status: PartDeclarationStatus;
  serial: string | null;
  noSerial: boolean;
  noOldPart: boolean;
  noOldPartReason: string | null;
  oldPartDisposition: OldPartDisposition | null;
  receiptRequired: boolean;
  receiptAmountVnd: number | null;
  notUsedReason: string | null;
  installedAt: string | null;
  photos: Record<PartEvidenceGroup, PartEvidenceView[]>;
  missing: PartMissing[];
}

const SOURCES = new Set<PartDeclarationSource>(['technician_bought', 'customer_supplied']);
const STATUSES = new Set<PartDeclarationStatus>(['declared', 'approved', 'installed', 'not_used']);
const MISSING = new Set<PartMissing>(['PART_OLD_PHOTO', 'OLD_PART_DISPOSITION', 'PART_NEW_PHOTO', 'SERIAL', 'PART_INSTALLED_PHOTO', 'PART_RECEIPT_PHOTO', 'RECEIPT_AMOUNT']);
const PHOTO_GROUPS: readonly PartEvidenceGroup[] = ['partOld', 'partNew', 'partInstalled', 'partReceipt'];

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function nullableMoney(value: unknown): number | null {
  return value === null ? null : typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function safePartEvidenceUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    const expiry = url.searchParams.get('expires_at');
    return url.protocol === 'https:' && !url.username && !url.password
      && expiry !== null && /^\d+$/.test(expiry) && Number(expiry) > 0
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function readPhoto(value: unknown): PartEvidenceView | null {
  const item = record(value);
  if (!item) return null;
  const id = text(item.id);
  const mediaUrl = safePartEvidenceUrl(item.mediaUrl);
  const type = text(item.type);
  const createdAt = text(item.createdAt);
  if (!id || !mediaUrl || !type || !createdAt) return null;
  return { id, type, mediaUrl, capturedAt: text(item.capturedAt), createdAt };
}

function readPart(value: unknown): PartDeclarationView | null {
  const item = record(value);
  if (!item || typeof item.id !== 'string' || typeof item.serviceOrderId !== 'string'
    || typeof item.name !== 'string' || !SOURCES.has(item.source as PartDeclarationSource)
    || !STATUSES.has(item.status as PartDeclarationStatus)
    || typeof item.quantity !== 'number' || !Number.isFinite(item.quantity)
    || typeof item.referencePriceVnd !== 'number' || !Number.isFinite(item.referencePriceVnd)) return null;
  const rawPhotos = record(item.photos);
  const photos = Object.fromEntries(PHOTO_GROUPS.map((group) => [
    group,
    (Array.isArray(rawPhotos?.[group]) ? rawPhotos[group] as unknown[] : []).map(readPhoto).filter((photo): photo is PartEvidenceView => photo !== null),
  ])) as Record<PartEvidenceGroup, PartEvidenceView[]>;
  return {
    id: item.id,
    serviceOrderId: item.serviceOrderId,
    quotationId: text(item.quotationId),
    additionalCostRequestId: text(item.additionalCostRequestId),
    name: item.name,
    brandModel: text(item.brandModel),
    quantity: item.quantity,
    source: item.source as PartDeclarationSource,
    referencePriceVnd: item.referencePriceVnd,
    note: text(item.note),
    warrantyDays: typeof item.warrantyDays === 'number' && Number.isInteger(item.warrantyDays) && item.warrantyDays >= 0 ? item.warrantyDays : null,
    status: item.status as PartDeclarationStatus,
    serial: text(item.serial),
    noSerial: item.noSerial === true,
    noOldPart: item.noOldPart === true,
    noOldPartReason: text(item.noOldPartReason),
    oldPartDisposition: item.oldPartDisposition === 'customer_kept' || item.oldPartDisposition === 'technician_took' ? item.oldPartDisposition : null,
    receiptRequired: item.receiptRequired === true,
    receiptAmountVnd: nullableMoney(item.receiptAmountVnd),
    notUsedReason: text(item.notUsedReason),
    installedAt: text(item.installedAt),
    photos,
    missing: Array.isArray(item.missing) ? item.missing.filter((entry): entry is PartMissing => MISSING.has(entry as PartMissing)) : [],
  };
}

export const smPartDeclarationsApi = {
  async list(orderId: string, scope: StaffKycRequestScope): Promise<PartDeclarationView[]> {
    const id = orderId.trim();
    if (!id || !scope.accessToken) throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    const response = await apiClient.get<unknown>(`/service-orders/${encodeURIComponent(id)}/part-declarations`, staffKycRequestConfig(scope, { params: { all: 'true', photoAccess: 'expiring' } }));
    const payload = record(response.data);
    const data = payload && Array.isArray(payload.data) ? payload.data : null;
    if (!data) throw new Error('Chưa tải được hồ sơ linh kiện. Vui lòng thử lại.');
    return data.map(readPart).filter((part): part is PartDeclarationView => part !== null);
  },
};
