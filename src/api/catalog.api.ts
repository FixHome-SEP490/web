// src/api/catalog.api.ts
import apiClient, { staffKycRequestConfig, type StaffKycRequestScope } from './client';
import type { PaginationMeta } from '../types';

export interface ServiceCategory {
  id: string;
  name: string;
  code: string;
  slug?: string | null;
  iconKey?: string | null;
  sortOrder: number;
  description?: string | null;
  isActive: boolean;
  services?: ServiceItem[];
}

export interface ServiceItem {
  id: string;
  categoryId: string;
  category?: ServiceCategory;
  name: string;
  code: string;
  slug?: string | null;
  description?: string | null;
  pricingMode?: 'FIXED_PRICE' | 'INSPECTION_REQUIRED' | 'fixed_price' | 'inspection_required';
  priceSummary?: {
    kind: 'fixed_range' | 'inspection_reference' | 'inspection_only';
    minLaborVnd: number | null;
    maxLaborVnd: number | null;
    /** Reference for survey-only services, not an approved minimum. */
    suggestedLaborVnd?: number;
  };
  unit?: string | null;
  fixedPrice?: number | null;
  scopeDescription?: string | null;
  basePrice?: number | null;
  minPrice?: number | null;
  maxPrice?: number | null;
  basePriceMin?: number;
  basePriceMax?: number;
  estimatedMinutes: number;
  isActive: boolean;
}

export interface ServiceListResponse {
  data: ServiceItem[];
  meta: PaginationMeta;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(message: string): never {
  throw new Error(message);
}

// Strict local envelope normalization following the known runtime contract
// `{ success: true, statusCode: number, message: string, data, meta? }`.
// Local to this adapter: the shared Axios client is unchanged and no mock
// fallback is invented here.
function unwrapEnvelope(payload: unknown, message: string): { data: unknown; meta?: unknown } {
  if (
    !isRecord(payload) ||
    payload.success !== true ||
    typeof payload.statusCode !== 'number' ||
    !Number.isInteger(payload.statusCode) ||
    typeof payload.message !== 'string' ||
    !('data' in payload)
  ) {
    invalid(message);
  }
  return { data: payload.data, meta: payload.meta };
}

function normalizePagination(payload: unknown, message: string): PaginationMeta {
  if (!isRecord(payload)) invalid(message);
  const { page, limit, total, totalPages } = payload;
  if (
    ![page, limit, total, totalPages].every(
      (value) => typeof value === 'number' && Number.isInteger(value),
    ) ||
    (page as number) < 1 ||
    (limit as number) < 1 ||
    (total as number) < 0 ||
    (totalPages as number) < 0
  ) {
    invalid(message);
  }
  return { page, limit, total, totalPages } as PaginationMeta;
}

function unwrapCategoryList(payload: unknown, message: string): ServiceCategory[] {
  const envelope = unwrapEnvelope(payload, message);
  if (!Array.isArray(envelope.data)) invalid(message);
  return envelope.data as ServiceCategory[];
}

function unwrapCategory(payload: unknown, message: string): ServiceCategory {
  const envelope = unwrapEnvelope(payload, message);
  if (!isRecord(envelope.data)) invalid(message);
  return envelope.data as unknown as ServiceCategory;
}

function unwrapServiceList(payload: unknown, message: string): ServiceListResponse {
  const envelope = unwrapEnvelope(payload, message);
  if (!Array.isArray(envelope.data) || envelope.meta === undefined) invalid(message);
  return {
    data: envelope.data as ServiceItem[],
    meta: normalizePagination(envelope.meta, message),
  };
}

function unwrapService(payload: unknown, message: string): ServiceItem {
  const envelope = unwrapEnvelope(payload, message);
  if (!isRecord(envelope.data)) invalid(message);
  return envelope.data as unknown as ServiceItem;
}

const writableCategory = ['name', 'slug', 'iconKey', 'sortOrder', 'description', 'isActive'];
const writableService = ['categoryId', 'name', 'slug', 'description', 'basePrice', 'minPrice', 'maxPrice', 'estimatedMinutes', 'pricingMode', 'unit', 'fixedPrice', 'scopeDescription', 'isActive'];
function writablePayload(dto: object, keys: string[]) {
  const prices = ['basePrice', 'minPrice', 'maxPrice', 'fixedPrice'];
  return Object.fromEntries(Object.entries(dto).filter(([key, value]) => keys.includes(key) && value !== undefined
    && !(prices.includes(key) && (value === null || value === '')))
    .map(([key, value]) => [key, key === 'description' && value === null ? '' : value]));
}

export const catalogApi = {
  // Public Category endpoints
  async getCategories(onlyActive = true): Promise<ServiceCategory[]> {
    const res = await apiClient.get<unknown>('/categories');
    const data = unwrapCategoryList(res.data, 'Backend returned an invalid category list response.');
    return onlyActive ? data.filter((c) => c.isActive) : data;
  },

  async getCategory(idOrSlug: string): Promise<ServiceCategory> {
    const res = await apiClient.get<unknown>(`/categories/${idOrSlug}`);
    return unwrapCategory(res.data, 'Backend returned an invalid category response.');
  },

  // Admin Category endpoints
  async getAdminCategories(): Promise<ServiceCategory[]> {
    const res = await apiClient.get<unknown>('/admin/categories');
    return unwrapCategoryList(res.data, 'Backend returned an invalid category list response.');
  },

  async createCategory(dto: Partial<ServiceCategory>): Promise<ServiceCategory> {
    const res = await apiClient.post<unknown>('/admin/categories', writablePayload(dto, [...writableCategory, 'code']));
    return unwrapCategory(res.data, 'Backend returned an invalid category response.');
  },

  async updateCategory(id: string, dto: Partial<ServiceCategory>): Promise<ServiceCategory> {
    const res = await apiClient.patch<unknown>(`/admin/categories/${id}`, writablePayload(dto, writableCategory));
    return unwrapCategory(res.data, 'Backend returned an invalid category response.');
  },

  async toggleCategoryStatus(id: string, isActive: boolean): Promise<ServiceCategory> {
    const res = await apiClient.patch<unknown>(`/admin/categories/${id}/status`, { isActive });
    return unwrapCategory(res.data, 'Backend returned an invalid category response.');
  },

  // Public Service endpoints
  async getServices(params?: {
    categoryId?: string;
    search?: string;
    page?: number;
    limit?: number;
  }, scope?: StaffKycRequestScope): Promise<ServiceListResponse> {
    const res = await apiClient.get<unknown>('/services', scope ? staffKycRequestConfig(scope, { params }) : { params });
    return unwrapServiceList(res.data, 'Backend returned an invalid service list response.');
  },

  async getService(idOrSlug: string): Promise<ServiceItem> {
    const res = await apiClient.get<unknown>(`/services/${idOrSlug}`);
    return unwrapService(res.data, 'Backend returned an invalid service response.');
  },

  // Admin Service endpoints
  async getAdminServices(params?: {
    categoryId?: string;
    search?: string;
    isActive?: boolean;
    page?: number;
    limit?: number;
  }): Promise<ServiceListResponse> {
    const res = await apiClient.get<unknown>('/admin/services', { params });
    return unwrapServiceList(res.data, 'Backend returned an invalid service list response.');
  },

  async createService(dto: Partial<ServiceItem>): Promise<ServiceItem> {
    const res = await apiClient.post<unknown>('/admin/services', writablePayload(dto, [...writableService, 'code']));
    return unwrapService(res.data, 'Backend returned an invalid service response.');
  },

  async updateService(id: string, dto: Partial<ServiceItem>): Promise<ServiceItem> {
    const res = await apiClient.patch<unknown>(`/admin/services/${id}`, writablePayload(dto, writableService));
    return unwrapService(res.data, 'Backend returned an invalid service response.');
  },

  async toggleServiceStatus(id: string, isActive: boolean): Promise<ServiceItem> {
    const res = await apiClient.patch<unknown>(`/admin/services/${id}/status`, { isActive });
    return unwrapService(res.data, 'Backend returned an invalid service response.');
  },
};

/** ADMIN 47: a Catalog V3 price tier of a service. The code is fixed; price, scope and availability are edited. */
export interface ServicePriceVariant {
  id: string;
  serviceId: string;
  variantCode: string;
  deviceAttributes: Record<string, unknown>;
  fixedLaborPriceVnd: number;
  includedScope: string;
  excludedScope: string | null;
  isActive: boolean;
  updatedAt: string;
}

export const priceVariantsApi = {
  async list(serviceId: string): Promise<ServicePriceVariant[]> {
    const res = await apiClient.get<{ data?: ServicePriceVariant[] } | ServicePriceVariant[]>(`/admin/services/${serviceId}/price-variants`);
    const body = res.data as { data?: ServicePriceVariant[] } | ServicePriceVariant[];
    return Array.isArray(body) ? body : body.data ?? [];
  },
  async update(serviceId: string, variantId: string,
    patch: Partial<Pick<ServicePriceVariant, 'fixedLaborPriceVnd' | 'includedScope' | 'excludedScope' | 'isActive'>>): Promise<ServicePriceVariant> {
    const res = await apiClient.patch<{ data?: ServicePriceVariant } | ServicePriceVariant>(`/admin/services/${serviceId}/price-variants/${variantId}`, patch);
    const body = res.data as { data?: ServicePriceVariant } | ServicePriceVariant;
    return 'data' in body && body.data ? body.data : body as ServicePriceVariant;
  },
};
