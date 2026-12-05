import apiClient from './client';

/** Admin "Giám sát bảo mật" (SEP-184, 05/12/2026). Figures kept in the API's memory since it last started. */
export type SecurityCounter =
  | 'requests'
  | 'status401'
  | 'status403'
  | 'status404'
  | 'status429'
  | 'status5xx'
  | 'loginOk'
  | 'loginFailed'
  | 'register'
  | 'captchaFailed'
  | 'aiAsk'
  | 'aiAnalyze'
  | 'aiRefused'
  | 'blocks';

export type SecurityCounts = Record<SecurityCounter, number>;

export interface SecurityAnomaly {
  code: string;
  level: 'high' | 'medium';
  message: string;
  since: string;
  subject: string | null;
}

export interface SecurityOverview {
  startedAt: string;
  now: string;
  last24h: SecurityCounts;
  lastHour: SecurityCounts;
  latency: { p50: number; p95: number };
  activeBlocks: number;
  anomalies: SecurityAnomaly[];
  health: {
    uptimeSeconds: number;
    memoryMb: number;
    aiAvailable: boolean;
    aiStatus: string;
    captchaConfigured: boolean;
    aiKeyConfigured: boolean;
  };
}

export interface SecurityPoint extends Partial<SecurityCounts> {
  start: string;
  p95: number;
}

export interface SecurityBlock {
  subject: string;
  kind: 'account' | 'login' | 'ai';
  reason: string;
  since: string;
  until: string;
  ip: string | null;
  strikes: number;
  user: { id: string; fullName: string | null; email: string | null; role: string } | null;
}

export interface SecurityEvent {
  at: string;
  type: string;
  subject: string;
  ip: string | null;
  route: string | null;
  detail: string | null;
  userId: string | null;
}

export interface SecurityError {
  at: string;
  method: string;
  route: string;
  status: number;
  message: string;
}

export interface SecurityTopRow {
  key: string;
  count: number;
}

const unwrap = <T>(payload: unknown, check: (data: unknown) => boolean): T => {
  const data = (payload as { data?: unknown } | null)?.data;
  if (!check(data)) throw new Error('Backend returned an invalid security response.');
  return data as T;
};
const isObject = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v);

export const adminSecurityApi = {
  async overview(): Promise<SecurityOverview> {
    const r = await apiClient.get<unknown>('/admin/security/overview');
    return unwrap(r.data, (d) => isObject(d) && isObject((d as SecurityOverview).last24h));
  },
  async timeseries(hours: 1 | 6 | 24, metrics: SecurityCounter[]): Promise<SecurityPoint[]> {
    const r = await apiClient.get<unknown>('/admin/security/timeseries', { params: { hours, metrics: metrics.join(',') } });
    return unwrap(r.data, Array.isArray);
  },
  async blocks(): Promise<SecurityBlock[]> {
    const r = await apiClient.get<unknown>('/admin/security/blocks');
    return unwrap(r.data, Array.isArray);
  },
  async release(subject: string): Promise<boolean> {
    const r = await apiClient.post<unknown>('/admin/security/blocks/release', null, { params: { subject } });
    return unwrap<{ released: boolean }>(r.data, isObject).released;
  },
  async events(params: { type?: string; hours?: number; limit?: number } = {}): Promise<SecurityEvent[]> {
    const r = await apiClient.get<unknown>('/admin/security/events', { params });
    return unwrap(r.data, Array.isArray);
  },
  async errors(): Promise<SecurityError[]> {
    const r = await apiClient.get<unknown>('/admin/security/errors');
    return unwrap(r.data, Array.isArray);
  },
  async top(by: 'ip' | 'user' | 'route', hours: 1 | 6 | 24): Promise<SecurityTopRow[]> {
    const r = await apiClient.get<unknown>('/admin/security/top', { params: { by, hours } });
    return unwrap(r.data, Array.isArray);
  },
};
