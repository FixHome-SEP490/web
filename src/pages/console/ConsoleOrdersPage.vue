<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { getActivePinia } from 'pinia';
import { useQueryClient } from '@tanstack/vue-query';
import {
  FileText,
  CirclePlay,
  CheckCircle2,
  CircleX,
  Search,
  RotateCcw,
  FileSpreadsheet,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  MoreHorizontal,
  LifeBuoy,
  User,
  Calendar,
} from 'lucide-vue-next';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleStatCard, { type ConsoleStatTone } from '../../components/console/ConsoleStatCard.vue';
import ConsoleTitleArtwork from '../../components/console/ConsoleTitleArtwork.vue';
import OrderPhoneLookup from '../../components/console/OrderPhoneLookup.vue';
import { ordersApi, type ConsoleOrderBoardDateField, type ServiceOrderItem } from '../../api/orders.api';
import { catalogApi, type ServiceItem } from '../../api/catalog.api';
import { dashboardApi, type OperationalDashboard } from '../../api/dashboard.api';
import type { StaffKycRequestScope } from '../../api/client';
import { usePagedList } from '../../composables/usePagedList';
import { useCachedQuery } from '../../composables/useCachedQuery';
import { REFERENCE_STALE_TIME } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import { SEARCH_MAX_LENGTH, useQueryChoice, useQueryPage, useQuerySearch, useQueryState } from '../../composables/useQueryState';
import { useAuthStore } from '../../stores/auth';
import { addDaysToKey, parseDayKey, vnDateString, vnDayKey, vnTimeString } from '../../utils/vn-time';
import { pageItems, pageRangeLabel } from '../../utils/pagination';
import { categoryIcon } from '../../components/booking/service-icons';
import { getServiceArtworkUrl } from '../../utils/service-presentation';
import { readAllPages } from '../../utils/csv-export';
import { userFacingError } from '../../utils/user-facing-error';
import { toast } from 'vue-sonner';

const PAGE_SIZE = 20;
const serviceOrderStates = ['IN_PROGRESS', 'ACCEPTED', 'EN_ROUTE', 'UNDER_REPAIR', 'COMPLETED', 'CANCELLED'] as const;
type StatusFilter = 'ALL' | (typeof serviceOrderStates)[number];
const statusOptions: { value: (typeof serviceOrderStates)[number]; label: string }[] = [
  { value: 'IN_PROGRESS', label: 'Đang thực hiện (tất cả)' },
  { value: 'ACCEPTED', label: 'Đã nhận đơn' },
  { value: 'EN_ROUTE', label: 'Đang di chuyển' },
  { value: 'UNDER_REPAIR', label: 'Đang sửa chữa' },
  { value: 'COMPLETED', label: 'Hoàn thành' },
  { value: 'CANCELLED', label: 'Đã huỷ' },
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isCanonicalUuid = (value: string): boolean => UUID_RE.test(value);

function isValidCalendarDayKey(key: string): boolean {
  const parsed = parseDayKey(key);
  if (!parsed) return false;
  if (parsed.month < 1 || parsed.month > 12 || parsed.day < 1 || parsed.day > 31) return false;
  const utc = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day));
  return utc.getUTCFullYear() === parsed.year && utc.getUTCMonth() === parsed.month - 1 && utc.getUTCDate() === parsed.day;
}

function formatDayKeyDisplay(key: string): string {
  const parsed = parseDayKey(key);
  if (!parsed) return key;
  return `${String(parsed.day).padStart(2, '0')}/${String(parsed.month).padStart(2, '0')}/${parsed.year}`;
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function httpStatusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('response' in error)) return undefined;
  const response = (error as { response?: { status?: unknown } }).response;
  return typeof response?.status === 'number' ? response.status : undefined;
}

const queryClient = useQueryClient();
const auth = getActivePinia() ? useAuthStore() : null;

const principal = computed(() => {
  if (!auth) return 'no-pinia';
  return [
    auth.token ?? '',
    auth.user?.id ?? '',
    String(auth.userRole ?? ''),
    [...auth.permissions].sort().join(','),
  ].join('|');
});

const principalCacheIdentity = computed(() => {
  if (!auth) return { userId: 'anonymous', role: 'unknown', permissions: [] as string[] };
  return {
    userId: auth.user?.id ?? 'anonymous',
    role: auth.userRole ?? 'unknown',
    permissions: [...auth.permissions].sort(),
  };
});

const canAccessBoard = computed(() => {
  if (!auth || !auth.token) return false;
  if (!auth.user) return true;
  if (!auth.hasAnyRole(['ADMIN', 'SERVICE_MANAGER'])) return false;
  if (auth.user.permissions !== undefined && !auth.hasPermission('order:read_related')) return false;
  return true;
});

const deniedState = ref<'none' | 'unauthenticated' | 'forbidden'>('none');
const effectiveDeniedState = computed<'none' | 'unauthenticated' | 'forbidden'>(() => {
  if (!auth || !auth.token) return 'unauthenticated';
  if (!canAccessBoard.value) return 'forbidden';
  return deniedState.value;
});

const inFlightControllers = new Set<AbortController>();
const boardKpiKey = [...queryKeys.consoleDashboard, 'orders-board'] as const;
const serviceCatalogKey = queryKeys.reference.services({ scope: 'console-orders-filter' });
const boardSession = ref(0);

function abortAllRequests() {
  for (const controller of inFlightControllers) {
    controller.abort();
  }
  inFlightControllers.clear();
}

async function readInBoardSession<T>(
  read: (scope: StaffKycRequestScope) => Promise<T>,
  denyBoardOnAuthFailure = false,
): Promise<T> {
  const accessToken = auth?.token ?? '';
  if (!canAccessBoard.value || !accessToken) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  const snapshot = principal.value;
  const controller = new AbortController();
  inFlightControllers.add(controller);
  const isCurrent = () => !controller.signal.aborted && snapshot === principal.value;
  try {
    const result = await read({ accessToken, signal: controller.signal });
    if (!isCurrent()) {
      throw Object.assign(new Error('Request aborted'), { name: 'CanceledError', code: 'ERR_CANCELED' });
    }
    return result;
  } catch (reason) {
    const status = httpStatusOf(reason);
    if (denyBoardOnAuthFailure && isCurrent() && (status === 401 || status === 403)) {
      deniedState.value = status === 401 ? 'unauthenticated' : 'forbidden';
      abortAllRequests();
      queryClient.removeQueries({ queryKey: ['orders', 'console'] });
      queryClient.removeQueries({ queryKey: boardKpiKey });
    }
    throw reason;
  } finally {
    inFlightControllers.delete(controller);
  }
}

// Status, search, serviceId, dateField, from, to and page live in the address bar;
// the server filters, searches (order code, customer, service; accents ignored) and pages.
const statusFilter = useQueryChoice<StatusFilter>('status', ['ALL', ...serviceOrderStates], 'ALL');
const { input: searchQuery, search } = useQuerySearch();
const serviceIdFilter = useQueryState<string>(
  'serviceId',
  (raw) => {
    const trimmed = raw?.trim() ?? '';
    return trimmed && isCanonicalUuid(trimmed) ? trimmed : 'ALL';
  },
  (value) => (value && value !== 'ALL' && isCanonicalUuid(value.trim()) ? value.trim() : undefined),
);
const dateFieldFilter = useQueryChoice<ConsoleOrderBoardDateField>('dateField', ['createdAt', 'scheduledAt'], 'createdAt');
const dateFrom = useQueryState<string>(
  'from',
  (raw) => {
    const trimmed = raw?.trim() ?? '';
    return isValidCalendarDayKey(trimmed) ? trimmed : '';
  },
  (value) => (isValidCalendarDayKey(value) ? value : undefined),
);
const dateTo = useQueryState<string>(
  'to',
  (raw) => {
    const trimmed = raw?.trim() ?? '';
    return isValidCalendarDayKey(trimmed) ? trimmed : '';
  },
  (value) => (isValidCalendarDayKey(value) ? value : undefined),
);
const routePage = useQueryPage();
// V4 W3: "Mã / tên" keeps the board search; "Số điện thoại" is an exact lookup whose number never enters the address.
const searchMode = useQueryChoice<'text' | 'phone'>('smode', ['text', 'phone'], 'text');
const phoneLookupFilter = computed(() => {
  const hasDateBounds = Boolean(dateFrom.value || dateTo.value);
  return {
    status: statusFilter.value === 'ALL' || statusFilter.value === 'IN_PROGRESS' ? undefined : statusFilter.value,
    statuses: statusFilter.value === 'IN_PROGRESS' ? ['ACCEPTED', 'EN_ROUTE', 'UNDER_REPAIR'] : undefined,
    serviceId: serviceIdFilter.value === 'ALL' ? undefined : serviceIdFilter.value,
    dateField: hasDateBounds || dateFieldFilter.value === 'scheduledAt' ? dateFieldFilter.value : undefined,
    dateFrom: dateFrom.value || undefined,
    dateTo: dateTo.value || undefined,
  };
});

// Track external route changes (back/forward) so restoring a URL keeps its page
// while own filter changes still reset back to page 1.
const appRouter = (() => {
  const r = getCurrentInstance()?.appContext.config.globalProperties.$router as
    | { currentRoute?: { value?: { path?: string; query?: Record<string, unknown> } } }
    | undefined;
  return r && r.currentRoute ? r : null;
})();
const initialRoutePath = appRouter?.currentRoute?.value?.path;
let restoringFromRoute = false;

if (appRouter?.currentRoute) {
  watch(
    () => appRouter.currentRoute!.value,
    (route) => {
      if (!route || route.path !== initialRoutePath) return;
      const q = route.query ?? {};
      const readQ = (k: string): string | undefined => {
        const v = q[k];
        return typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : undefined;
      };
      const rawPage = Number(readQ('page'));
      const targetPage = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
      const rawStatus = readQ('status') ?? '';
      const targetStatus = (['ALL', ...serviceOrderStates] as readonly string[]).includes(rawStatus)
        ? (rawStatus as StatusFilter)
        : 'ALL';
      const targetSearch = (readQ('q') ?? '').trim().slice(0, SEARCH_MAX_LENGTH);
      const rawSvc = readQ('serviceId')?.trim() ?? '';
      const targetService = rawSvc && isCanonicalUuid(rawSvc) ? rawSvc : 'ALL';
      const targetDateField: ConsoleOrderBoardDateField = readQ('dateField') === 'scheduledAt' ? 'scheduledAt' : 'createdAt';
      const rawFrom = readQ('from')?.trim() ?? '';
      const targetFrom = isValidCalendarDayKey(rawFrom) ? rawFrom : '';
      const rawTo = readQ('to')?.trim() ?? '';
      const targetTo = isValidCalendarDayKey(rawTo) ? rawTo : '';

      const differs =
        targetPage !== routePage.value ||
        targetStatus !== statusFilter.value ||
        targetSearch !== search.value ||
        targetService !== serviceIdFilter.value ||
        targetDateField !== dateFieldFilter.value ||
        targetFrom !== dateFrom.value ||
        targetTo !== dateTo.value;

      if (differs) {
        restoringFromRoute = true;
        void nextTick(() => {
          restoringFromRoute = false;
        });
      }
    },
    { flush: 'sync' },
  );
}

const managedPage = computed<number>({
  get: () => routePage.value,
  set: (value: number) => {
    if (restoringFromRoute && value === 1) return;
    routePage.value = value;
  },
});

// Date range filter presets & atomic custom draft
type DateFilterType = 'ALL' | 'TODAY' | '7_DAYS' | '30_DAYS' | 'THIS_MONTH' | 'LAST_MONTH' | 'CUSTOM';
const draftDateFrom = ref<string>(dateFrom.value);
const draftDateTo = ref<string>(dateTo.value);
const dateValidationError = ref<string>('');
const isDatePickerOpen = ref<boolean>(false);
const datePickerRef = ref<HTMLElement | null>(null);

watch([dateFrom, dateTo], ([from, to]) => {
  draftDateFrom.value = from;
  draftDateTo.value = to;
  dateValidationError.value = '';
});

function presetDateBounds(
  preset: Exclude<DateFilterType, 'ALL' | 'CUSTOM'>,
  todayKey = vnDayKey(),
): { from: string; to: string } {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const parsed = parseDayKey(todayKey)!;
  if (preset === 'TODAY') return { from: todayKey, to: todayKey };
  if (preset === '7_DAYS') return { from: addDaysToKey(todayKey, -6), to: todayKey };
  if (preset === '30_DAYS') return { from: addDaysToKey(todayKey, -29), to: todayKey };
  if (preset === 'THIS_MONTH') {
    return {
      from: `${parsed.year}-${pad2(parsed.month)}-01`,
      to: `${parsed.year}-${pad2(parsed.month)}-${pad2(lastDayOfMonth(parsed.year, parsed.month))}`,
    };
  }
  const prevYear = parsed.month === 1 ? parsed.year - 1 : parsed.year;
  const prevMonth = parsed.month === 1 ? 12 : parsed.month - 1;
  return {
    from: `${prevYear}-${pad2(prevMonth)}-01`,
    to: `${prevYear}-${pad2(prevMonth)}-${pad2(lastDayOfMonth(prevYear, prevMonth))}`,
  };
}

const activeDatePreset = computed<DateFilterType>(() => {
  if (!dateFrom.value && !dateTo.value) return 'ALL';
  if (!dateFrom.value || !dateTo.value) return 'CUSTOM';
  const todayKey = vnDayKey();
  for (const preset of ['TODAY', '7_DAYS', '30_DAYS', 'THIS_MONTH', 'LAST_MONTH'] as const) {
    const bounds = presetDateBounds(preset, todayKey);
    if (bounds.from === dateFrom.value && bounds.to === dateTo.value) return preset;
  }
  return 'CUSTOM';
});

const datePresets: { value: Exclude<DateFilterType, 'CUSTOM'>; label: string }[] = [
  { value: 'ALL', label: 'Tất cả thời gian' },
  { value: 'TODAY', label: 'Hôm nay' },
  { value: '7_DAYS', label: '7 ngày qua' },
  { value: '30_DAYS', label: '30 ngày qua' },
  { value: 'THIS_MONTH', label: 'Tháng này' },
  { value: 'LAST_MONTH', label: 'Tháng trước' },
];

const dateRangeLabel = computed(() => {
  if (activeDatePreset.value === 'ALL') return 'Chọn khoảng thời gian';
  if (activeDatePreset.value === 'TODAY') return 'Hôm nay';
  if (activeDatePreset.value === '7_DAYS') return '7 ngày qua';
  if (activeDatePreset.value === '30_DAYS') return '30 ngày qua';
  if (activeDatePreset.value === 'THIS_MONTH') return 'Tháng này';
  if (activeDatePreset.value === 'LAST_MONTH') return 'Tháng trước';
  if (dateFrom.value && dateTo.value) {
    return `${formatDayKeyDisplay(dateFrom.value)} – ${formatDayKeyDisplay(dateTo.value)}`;
  }
  if (dateFrom.value) return `Từ ${formatDayKeyDisplay(dateFrom.value)}`;
  if (dateTo.value) return `Đến ${formatDayKeyDisplay(dateTo.value)}`;
  return 'Tùy chọn ngày';
});

function toggleDatePicker() {
  if (!isDatePickerOpen.value) {
    draftDateFrom.value = dateFrom.value;
    draftDateTo.value = dateTo.value;
    dateValidationError.value = '';
  }
  isDatePickerOpen.value = !isDatePickerOpen.value;
}

function selectDatePreset(preset: Exclude<DateFilterType, 'CUSTOM'>) {
  dateValidationError.value = '';
  if (preset === 'ALL') {
    dateFrom.value = '';
    dateTo.value = '';
    draftDateFrom.value = '';
    draftDateTo.value = '';
  } else {
    const bounds = presetDateBounds(preset);
    dateFrom.value = bounds.from;
    dateTo.value = bounds.to;
    draftDateFrom.value = bounds.from;
    draftDateTo.value = bounds.to;
  }
  isDatePickerOpen.value = false;
}

function applyCustomDate() {
  const from = draftDateFrom.value.trim();
  const to = draftDateTo.value.trim();
  if (from && !isValidCalendarDayKey(from)) {
    dateValidationError.value = 'Từ ngày không hợp lệ. Vui lòng kiểm tra lại.';
    return;
  }
  if (to && !isValidCalendarDayKey(to)) {
    dateValidationError.value = 'Đến ngày không hợp lệ. Vui lòng kiểm tra lại.';
    return;
  }
  if (from && to && from > to) {
    dateValidationError.value = 'Từ ngày không được lớn hơn đến ngày.';
    return;
  }
  dateValidationError.value = '';
  dateFrom.value = from;
  dateTo.value = to;
  isDatePickerOpen.value = false;
}

function clearDateFilter() {
  dateValidationError.value = '';
  dateFrom.value = '';
  dateTo.value = '';
  draftDateFrom.value = '';
  draftDateTo.value = '';
  isDatePickerOpen.value = false;
}

const isDateRangeReversed = computed(() => Boolean(dateFrom.value && dateTo.value && dateFrom.value > dateTo.value));

const hasFilters = computed(
  () =>
    Boolean(searchQuery.value.trim()) ||
    statusFilter.value !== 'ALL' ||
    serviceIdFilter.value !== 'ALL' ||
    dateFieldFilter.value !== 'createdAt' ||
    Boolean(dateFrom.value) ||
    Boolean(dateTo.value),
);

const resetFilters = () => {
  searchQuery.value = '';
  search.value = '';
  statusFilter.value = 'ALL';
  serviceIdFilter.value = 'ALL';
  dateFieldFilter.value = 'createdAt';
  dateFrom.value = '';
  dateTo.value = '';
  draftDateFrom.value = '';
  draftDateTo.value = '';
  dateValidationError.value = '';
  isDatePickerOpen.value = false;
};

watch(
  principal,
  () => {
    abortAllRequests();
    boardSession.value += 1;
    deniedState.value = 'none';
    queryClient.removeQueries({ queryKey: ['orders', 'console'] });
    queryClient.removeQueries({ queryKey: boardKpiKey });
    queryClient.removeQueries({ queryKey: serviceCatalogKey });
  },
  { flush: 'sync' },
);

const boardEnabled = computed(
  () => canAccessBoard.value && effectiveDeniedState.value === 'none' && !isDateRangeReversed.value && searchMode.value === 'text',
);

const {
  page,
  loading,
  error: rawLoadError,
  load: loadOrders,
  changingPage,
  prefetch,
  query: boardQuery,
} = usePagedList<ServiceOrderItem>({
  key: () =>
    queryKeys.orders.console({
      status: statusFilter.value,
      search: search.value,
      serviceId: serviceIdFilter.value,
      dateField: dateFieldFilter.value,
      dateFrom: dateFrom.value,
      dateTo: dateTo.value,
      userId: principalCacheIdentity.value.userId,
      role: principalCacheIdentity.value.role,
      permissions: principalCacheIdentity.value.permissions,
      session: boardSession.value,
    }),
  page: managedPage,
  pageSize: PAGE_SIZE,
  enabled: () => boardEnabled.value,
  fetch: async (p, size) => {
    if (isDateRangeReversed.value) {
      throw new Error('Từ ngày không được lớn hơn đến ngày.');
    }
    return readInBoardSession((scope) => ordersApi.getConsoleOrdersBoardPage(p, size, boardFilter(), scope), true);
  },
});

/** The filters on screen, as the board API takes them: the list and the export read the same orders. */
function boardFilter() {
  const hasDateBounds = Boolean(dateFrom.value || dateTo.value);
  return {
    status: statusFilter.value === 'ALL' || statusFilter.value === 'IN_PROGRESS' ? undefined : statusFilter.value,
    statuses: statusFilter.value === 'IN_PROGRESS' ? (['ACCEPTED', 'EN_ROUTE', 'UNDER_REPAIR'] as ServiceOrderItem['status'][]) : undefined,
    search: search.value,
    serviceId: serviceIdFilter.value === 'ALL' ? undefined : serviceIdFilter.value,
    dateField: hasDateBounds || dateFieldFilter.value === 'scheduledAt' ? dateFieldFilter.value : undefined,
    dateFrom: dateFrom.value || undefined,
    dateTo: dateTo.value || undefined,
  };
}

const loadError = computed<unknown>(() => {
  if (effectiveDeniedState.value !== 'none' || isDateRangeReversed.value) return null;
  return rawLoadError.value;
});

const orders = computed<ServiceOrderItem[]>(() => {
  if (effectiveDeniedState.value !== 'none' || isDateRangeReversed.value || loadError.value) return [];
  return boardQuery.data.value?.items ?? [];
});

const total = computed<number | null>(() => {
  if (effectiveDeniedState.value !== 'none' || isDateRangeReversed.value || loadError.value) return null;
  return boardQuery.data.value?.total ?? null;
});

// Service catalog options from GET /services
const servicesQuery = useCachedQuery<ServiceItem[]>({
  key: () => [...serviceCatalogKey, boardSession.value],
  staleTime: REFERENCE_STALE_TIME,
  enabled: () => canAccessBoard.value && effectiveDeniedState.value === 'none',
  fetch: async () => {
    try {
      return await readInBoardSession(async (scope) => {
        const first = await catalogApi.getServices({ page: 1, limit: 100 }, scope);
        const items = [...first.data];
        const totalPages = Math.min(first.meta?.totalPages ?? 1, 5);
        for (let p = 2; p <= totalPages; p += 1) {
          const next = await catalogApi.getServices({ page: p, limit: 100 }, scope);
          items.push(...next.data);
        }
        return items;
      });
    } catch {
      return [];
    }
  },
});

const serviceOptions = computed<{ id: string; name: string }[]>(() => {
  const seen = new Set<string>();
  const list: { id: string; name: string }[] = [];
  for (const item of servicesQuery.data.value ?? []) {
    if (!item?.id || !item?.name || seen.has(item.id)) continue;
    seen.add(item.id);
    list.push({ id: item.id, name: item.name });
  }
  return list;
});

const hasSelectedServiceInOptions = computed(
  () => serviceIdFilter.value === 'ALL' || serviceOptions.value.some((s) => s.id === serviceIdFilter.value),
);

const selectedServiceLabel = computed(() => {
  if (serviceIdFilter.value === 'ALL') return 'Tất cả dịch vụ';
  return serviceOptions.value.find((s) => s.id === serviceIdFilter.value)?.name ?? 'Dịch vụ đã chọn';
});

// Operational Dashboard query for real 4 KPI counts (unchanged)
const opsQuery = useCachedQuery({
  key: () => [
    ...boardKpiKey,
    principalCacheIdentity.value.userId,
    principalCacheIdentity.value.role,
    principalCacheIdentity.value.permissions,
    boardSession.value,
  ],
  enabled: () => canAccessBoard.value && effectiveDeniedState.value === 'none',
  fetch: async () => {
    try {
      return await readInBoardSession((scope) => dashboardApi.getOperational(scope));
    } catch {
      return null;
    }
  },
});

const ops = computed<OperationalDashboard | null>(() => {
  if (effectiveDeniedState.value !== 'none') return null;
  const data = opsQuery.data.value;
  if (!data) return null;
  const d = data as unknown;
  if (typeof d === 'object' && d !== null && 'ops' in d) {
    return (d as { ops: OperationalDashboard }).ops;
  }
  return data as OperationalDashboard;
});

// L09: the cards count every order on the platform. `ordersByStatus` groups by status, so a
// status missing from a list that was returned means 0; a list that was not returned at all
// leaves "Tổng đơn", "Hoàn thành" and "Đã hủy" without a number instead of borrowing the
// filtered list's total.
const statusCounts = computed(() => (Array.isArray(ops.value?.ordersByStatus) ? ops.value.ordersByStatus : null));
const countOf = (status: string): number | null => {
  if (!statusCounts.value) return null;
  return Number(statusCounts.value.find((s) => s.status.toLowerCase() === status.toLowerCase())?.count ?? 0);
};

const completedCount = computed(() => countOf('completed'));
const cancelledCount = computed(() => countOf('cancelled'));
const activeCount = computed<number | null>(() => (typeof ops.value?.activeOrders === 'number' ? ops.value.activeOrders : null));

const totalOrdersCount = computed<number | null>(() => {
  if (!statusCounts.value) return null;
  const sumStatuses = statusCounts.value.reduce((sum, s) => sum + Number(s.count), 0);
  return Math.max(sumStatuses, (completedCount.value ?? 0) + (activeCount.value ?? 0) + (cancelledCount.value ?? 0));
});
// The pill next to the title (shown only once the list below has loaded) may use the list total.
const headerOrdersCount = computed(() => totalOrdersCount.value ?? total.value);

// A failed read says so instead of showing 0; the reason goes on the small line under the
// card so the large number style only ever holds a number.
const kpiState = computed<'loading' | 'ready' | 'unavailable'>(() => {
  if (ops.value) return 'ready';
  return opsQuery.data.value === undefined && effectiveDeniedState.value === 'none' ? 'loading' : 'unavailable';
});
const KPI_SCOPE = 'Toàn hệ thống';
const kpiDisplay = (count: number | null): { value: number | string; sublabel: string } => {
  if (kpiState.value === 'loading') return { value: '', sublabel: KPI_SCOPE };
  if (kpiState.value === 'unavailable') return { value: '—', sublabel: `${KPI_SCOPE} · Chưa tải được` };
  if (count === null) return { value: '—', sublabel: `${KPI_SCOPE} · Chưa có dữ liệu` };
  return { value: count, sublabel: KPI_SCOPE };
};

// 4 KPI Cards configuration - clean interactive filters synced with statusFilter
const kpiCards = computed<{ key: 'total' | 'active' | 'completed' | 'cancelled'; label: string; value: number | string; sublabel: string; icon: typeof FileText; tone: ConsoleStatTone }[]>(() => [
  {
    key: 'total',
    label: 'Tổng đơn',
    ...kpiDisplay(totalOrdersCount.value),
    icon: FileText,
    tone: 'neutral',
  },
  {
    key: 'active',
    label: 'Đang thực hiện',
    ...kpiDisplay(activeCount.value),
    icon: CirclePlay,
    tone: 'brand',
  },
  {
    key: 'completed',
    label: 'Hoàn thành',
    ...kpiDisplay(completedCount.value),
    icon: CheckCircle2,
    tone: 'success',
  },
  {
    key: 'cancelled',
    label: 'Đã hủy',
    ...kpiDisplay(cancelledCount.value),
    icon: CircleX,
    tone: 'danger',
  },
]);

const isKpiActive = (key: 'total' | 'active' | 'completed' | 'cancelled') => {
  if (key === 'total') return statusFilter.value === 'ALL';
  if (key === 'active') return ['IN_PROGRESS', 'ACCEPTED', 'EN_ROUTE', 'UNDER_REPAIR'].includes(statusFilter.value);
  if (key === 'completed') return statusFilter.value === 'COMPLETED';
  return statusFilter.value === 'CANCELLED';
};

const selectKpiStatus = (key: 'total' | 'active' | 'completed' | 'cancelled') => {
  if (key === 'total') {
    statusFilter.value = 'ALL';
    return;
  }
  const target: StatusFilter = key === 'active' ? 'IN_PROGRESS' : key === 'completed' ? 'COMPLETED' : 'CANCELLED';
  statusFilter.value = isKpiActive(key) ? 'ALL' : target;
};

// Pagination calculations
const totalPagesCount = computed(() => Math.ceil((total.value ?? 0) / PAGE_SIZE));
const paginationItems = computed(() => pageItems(page.value, totalPagesCount.value));
const paginationRange = computed(() => {
  if (!total.value || total.value <= 0) return '0';
  const from = Math.min((page.value - 1) * PAGE_SIZE + 1, total.value);
  const to = Math.min(page.value * PAGE_SIZE, total.value);
  return `${from} – ${to}`;
});

function goToPage(target: number) {
  if (loading.value || target < 1 || target > totalPagesCount.value || target === page.value) return;
  page.value = target;
}

// Helpers for table data display
function getCustomerInitial(name?: string | null): string {
  if (!name) return 'K';
  const trimmed = name.trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : 'K';
}

function formatPhone(phone?: string | null): string {
  if (!phone) return '';
  const cleaned = phone.replace(/\D/g, '');
  if (cleaned.length === 10) {
    return `${cleaned.slice(0, 4)} ${cleaned.slice(4, 7)} ${cleaned.slice(7)}`;
  }
  return phone;
}

function formatTechInfo(tech?: { id?: string; fullName?: string; phoneNumber?: string }) {
  if (!tech || !tech.fullName) return null;
  const match = tech.fullName.match(/^(.*?)\s*\((KTV-?[^)]+)\)$/i);
  if (match) {
    const rawCode = match[2].toUpperCase();
    const numPart = rawCode.replace(/\D/g, '');
    const code = numPart ? `KTV-${numPart.padStart(3, '0')}` : rawCode;
    return {
      name: match[1].trim(),
      code,
    };
  }
  const parenMatch = tech.fullName.match(/^(.*?)\s*\(([^)]+)\)$/i);
  let name = tech.fullName;
  let codeSeed = '';
  if (parenMatch) {
    name = parenMatch[1].trim();
    const digitsInParen = parenMatch[2].replace(/\D/g, '');
    if (digitsInParen) {
      codeSeed = digitsInParen;
    }
  }
  const rawDigits = codeSeed || (tech.id || '').replace(/\D/g, '');
  const trimmed = rawDigits.replace(/^0+/, '') || rawDigits;
  const numPart = trimmed.length > 4 ? trimmed.slice(-4) : trimmed;
  const code = numPart
    ? `KTV-${numPart.padStart(3, '0')}`
    : tech.id
      ? `KTV-${tech.id.slice(0, 3).toUpperCase()}`
      : 'KTV';
  return {
    name,
    code,
  };
}

function formatCurrencyClean(amount: number | null | undefined): string {
  if (amount == null) return '0 đ';
  const num = Math.round(Number(amount));
  return `${num.toLocaleString('vi-VN')} đ`;
}

// Service artwork image error fallback tracking
const artworkErrors = ref<Record<string, boolean>>({});
function onArtworkError(id: string) {
  artworkErrors.value[id] = true;
}

// Action dropdown menu state
const activeMenuId = ref<string | null>(null);
// A click anywhere on a row opens the order, like the warranty list; links, buttons and the menu keep their own action.
const rowRouter = getCurrentInstance()?.appContext.config.globalProperties.$router;
function openRow(event: MouseEvent, id: string) {
  const target = event.target as HTMLElement | null;
  if (target?.closest('a, button, input, select, [role=menu]')) return;
  if (window.getSelection()?.toString()) return;
  void rowRouter?.push(`/console/orders/${id}`);
}

function toggleMenu(id: string) {
  activeMenuId.value = activeMenuId.value === id ? null : id;
}

function closeMenus(e?: MouseEvent) {
  if (e && datePickerRef.value && datePickerRef.value.contains(e.target as Node)) {
    // Click was inside date picker popover
  } else {
    isDatePickerOpen.value = false;
  }
  activeMenuId.value = null;
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('click', closeMenus);
  }
});

onBeforeUnmount(() => {
  abortAllRequests();
  if (typeof window !== 'undefined') {
    window.removeEventListener('click', closeMenus);
  }
});

function getDetailedStatus(row: ServiceOrderItem): { orderStatus: string; paymentStatus: string; note: string } {
  let orderStatus = '';
  let note = '';
  if (row.workStopped === true && row.operationalDisposition === 'STOPPED') {
    orderStatus = 'Đã dừng sửa – cần đối soát';
    note = 'Đã dừng công việc tại hiện trường, chờ đối soát xử lý';
  } else {
    const s = String(row.status).toUpperCase();
    switch (s) {
      case 'COMPLETED':
        orderStatus = 'Hoàn thành';
        break;
      case 'CANCELLED':
        orderStatus = 'Đã hủy';
        break;
      case 'UNDER_REPAIR':
        orderStatus = 'Đang sửa chữa';
        break;
      case 'EN_ROUTE':
        orderStatus = 'Đang di chuyển';
        break;
      case 'ACCEPTED':
        orderStatus = 'Đã nhận đơn';
        break;
      default:
        orderStatus = row.status || '—';
    }
  }

  const p = String(row.paymentStatus || '').toUpperCase();
  let paymentStatus = 'Chưa thanh toán';
  if (p === 'PAID') paymentStatus = 'Đã thanh toán';
  else if (p === 'REFUNDED') paymentStatus = 'Đã hoàn tiền';

  return { orderStatus, paymentStatus, note };
}

// Excel/CSV export of every order matching the filters (PO 23/12/2026: by period, not only the page on
// screen), read 100 a request and capped at 5,000 so a huge range cannot hang the tab. UTF-8 BOM.
const exporting = ref(false);
const EXPORT_PAGE_SIZE = 100;
const EXPORT_MAX_PAGES = 50;
async function exportToCsv() {
  // V4b W2: the phone lookup shows its own results; this page's list is not what is on screen, so never export it.
  if (searchMode.value !== 'text' || exporting.value) return;
  if (effectiveDeniedState.value !== 'none' || isDateRangeReversed.value || loadError.value) return;
  if (!orders.value.length) return;
  exporting.value = true;
  let exportItems: ServiceOrderItem[];
  let matched = 0;
  try {
    const filter = boardFilter();
    const all = await readAllPages(async (p) => {
      const result = await readInBoardSession((scope) => ordersApi.getConsoleOrdersBoardPage(p, EXPORT_PAGE_SIZE, filter, scope));
      return { rows: result.items, total: result.total, totalPages: Math.ceil(result.total / EXPORT_PAGE_SIZE) };
    }, EXPORT_MAX_PAGES);
    exportItems = all.rows;
    matched = all.total;
  } catch (reason) {
    toast.error(userFacingError(reason, 'Chưa xuất được file. Vui lòng thử lại.'));
    return;
  } finally {
    exporting.value = false;
  }
  if (!exportItems.length) return;

  const now = new Date();
  const exportTimeStr = `${vnDateString(now)} ${vnTimeString(now)}`;

  // Totals of the exported orders
  const totalAmount = exportItems.reduce((sum, o) => sum + (o.grandTotal || 0), 0);
  const totalLabor = exportItems.reduce((sum, o) => sum + (o.laborTotal || 0), 0);
  const totalParts = exportItems.reduce((sum, o) => sum + (o.partsTotal || 0), 0);

  // Status & filter summary text
  const currentStatusLabel = statusOptions.find((opt) => opt.value === statusFilter.value)?.label || 'Tất cả trạng thái';
  const currentServiceLabel = selectedServiceLabel.value;
  const currentDateFieldLabel = dateFieldFilter.value === 'scheduledAt' ? 'Theo lịch hẹn' : 'Theo ngày tạo';
  const currentTimeLabel = dateRangeLabel.value;

  const reportMetadata = [
    ['HỆ THỐNG QUẢN LÝ DỊCH VỤ SỬA CHỮA FIXHOME - BÁO CÁO DANH SÁCH ĐƠN SỬA CHỮA THEO BỘ LỌC'],
    [
      `Thời gian xuất: ${exportTimeStr}`,
      `Người xuất: Quản trị viên FixHome`,
      exportItems.length < matched
        ? `Đã xuất ${exportItems.length} / ${matched} đơn phù hợp (tối đa ${EXPORT_PAGE_SIZE * EXPORT_MAX_PAGES} đơn, thu hẹp bộ lọc để xuất phần còn lại)`
        : `Số đơn: ${matched} đơn phù hợp`,
    ],
    [
      `Bộ lọc: Trạng thái: ${currentStatusLabel}`,
      `Dịch vụ: ${currentServiceLabel}`,
      `Mốc thời gian: ${currentDateFieldLabel}`,
      `Khoảng thời gian: ${currentTimeLabel}`,
    ],
    [], // Blank separator row
  ];

  const headers = [
    'STT',
    'Mã đơn hàng',
    'Ngày tạo',
    'Tên dịch vụ',
    'Địa chỉ khách hàng',
    'Tên khách hàng',
    'Số điện thoại',
    'Kỹ thuật viên',
    'Mã KTV',
    'Tiền công (VNĐ)',
    'Tiền linh kiện (VNĐ)',
    'Tổng tiền (VNĐ)',
    'Trạng thái đơn hàng',
    'Trạng thái thanh toán',
    'Ghi chú nghiệp vụ',
  ];

  const rows = exportItems.map((o, index) => {
    const tech = formatTechInfo(o.technician);
    const { orderStatus, paymentStatus, note } = getDetailedStatus(o);
    const phone = o.customerPhone ? `="${formatPhone(o.customerPhone)}"` : '""';
    return [
      index + 1,
      `="${o.code}"`,
      `"${vnDateString(o.createdAt)}"`,
      `"${(o.serviceName || '').replace(/"/g, '""')}"`,
      `"${(o.addressSummary || '').replace(/"/g, '""')}"`,
      `"${(o.customerName || '').replace(/"/g, '""')}"`,
      phone,
      `"${(tech?.name || 'Chưa phân công').replace(/"/g, '""')}"`,
      `"${tech?.code || '—'}"`,
      o.laborTotal ?? 0,
      o.partsTotal ?? 0,
      o.grandTotal ?? 0,
      `"${orderStatus}"`,
      `"${paymentStatus}"`,
      `"${note}"`,
    ];
  });

  const summaryRow = [
    '"TỔNG CỘNG"',
    '""',
    '""',
    '""',
    '""',
    '""',
    '""',
    '""',
    '""',
    totalLabor,
    totalParts,
    totalAmount,
    `"Tổng ${exportItems.length} đơn"`,
    '""',
    '""',
  ];

  const allLines = [
    ...reportMetadata.map((line) => line.map((cell) => `"${cell}"`).join(',')),
    headers.map((h) => `"${h}"`).join(','),
    ...rows.map((r) => r.join(',')),
    summaryRow.join(','),
  ];

  const csvContent = '\uFEFF' + allLines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `FixHome-DonSuaChua-${vnDayKey(now)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
</script>

<template>
  <div class="space-y-6 pb-12 font-sans">
    <!-- A. Header -->
    <header class="animate-slide-up flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
      <div class="flex items-center gap-3.5">
        <ConsoleTitleArtwork src="/images/ui/console-orders.png" />
        <div>
          <div class="flex items-center gap-3">
            <h1 class="text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
              Đơn sửa chữa
            </h1>
            <span
              v-if="effectiveDeniedState === 'none' && !loading && !loadError && headerOrdersCount != null"
              class="inline-flex items-center justify-center rounded-full bg-slate-100 px-2.5 py-0.5 font-num text-xs font-semibold text-slate-700"
            >
              {{ headerOrdersCount }}
            </span>
          </div>
          <p class="mt-0.5 text-sm text-ink-500">
            Quản lý và theo dõi các đơn sửa chữa trên hệ thống
          </p>
        </div>
      </div>
    </header>

    <!-- B. Bốn thẻ thống kê (4 KPI Cards) -->
    <section class="animate-slide-up-delay-1 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Thống kê đơn sửa chữa">
      <ConsoleStatCard
        v-for="kpi in kpiCards"
        :key="kpi.key"
        interactive
        :active="isKpiActive(kpi.key)"
        :loading="kpiState === 'loading'"
        :label="kpi.label"
        :value="kpi.value"
        :sublabel="kpi.sublabel"
        :data-testid="`orders-kpi-${kpi.key}`"
        :icon="kpi.icon"
        :tone="kpi.tone"
        @click="selectKpiStatus(kpi.key)"
      />
    </section>

    <!-- C. Thanh tìm kiếm và bộ lọc (Search and Filter bar) -->
    <section class="animate-slide-up-delay-2 relative z-20 flex flex-wrap items-center gap-3">
      <!-- 0. How to search: code/name or a whole phone number, side by side with the field -->
      <div class="flex shrink-0 gap-1.5" role="group" aria-label="Cách tìm đơn" data-testid="orders-search-mode">
        <button
          v-for="mode in ([{ key: 'text', label: 'Mã / tên' }, { key: 'phone', label: 'Số điện thoại' }] as const)"
          :key="mode.key"
          type="button"
          :aria-pressed="searchMode === mode.key"
          :data-testid="`orders-search-mode-${mode.key}`"
          :class="searchMode === mode.key ? 'border-brand-200 bg-brand-50 text-brand-800' : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
          class="min-h-11 cursor-pointer rounded-full border px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-brand-500"
          @click="searchMode = mode.key"
        >{{ mode.label }}</button>
      </div>
      <!-- 1. Search input -->
      <div v-if="searchMode === 'text'" class="relative min-w-[260px] flex-1 max-w-sm">
        <Search :size="16" class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-400" aria-hidden="true" />
        <input
          v-model="searchQuery"
          type="search"
          placeholder="Tìm mã đơn, khách hàng, dịch vụ"
          aria-label="Tìm đơn sửa chữa"
          :maxlength="SEARCH_MAX_LENGTH"
          class="h-10 w-full rounded-xl border border-ink-200 bg-white pl-9 pr-3 text-sm text-ink-900 placeholder:text-ink-400 transition-colors focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
        />
      </div>

      <!-- 2. Status dropdown -->
      <div class="relative min-w-[155px]">
        <select
          v-model="statusFilter"
          class="h-10 w-full appearance-none rounded-xl border border-ink-200 bg-white pl-3.5 pr-8 text-sm text-ink-700 transition-colors hover:border-ink-300 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          aria-label="Lọc theo trạng thái"
        >
          <option value="ALL">Tất cả trạng thái</option>
          <option v-for="opt in statusOptions" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
        <ChevronDown :size="15" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-400" aria-hidden="true" />
      </div>

      <!-- 3. Service dropdown -->
      <div class="relative min-w-[160px]">
        <select
          v-model="serviceIdFilter"
          class="h-10 w-full appearance-none rounded-xl border border-ink-200 bg-white pl-3.5 pr-8 text-sm text-ink-700 transition-colors hover:border-ink-300 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          :class="{ 'border-brand-500 text-brand-700 bg-brand-50/20': serviceIdFilter !== 'ALL' }"
          aria-label="Lọc theo loại dịch vụ"
        >
          <option value="ALL">Tất cả dịch vụ</option>
          <option v-if="!hasSelectedServiceInOptions" :value="serviceIdFilter">
            Dịch vụ đã chọn
          </option>
          <option v-for="srv in serviceOptions" :key="srv.id" :value="srv.id">
            {{ srv.name }}
          </option>
        </select>
        <ChevronDown :size="15" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-400" aria-hidden="true" />
      </div>

      <!-- 4. Date field selector -->
      <div class="relative min-w-[145px]">
        <select
          v-model="dateFieldFilter"
          class="h-10 w-full appearance-none rounded-xl border border-ink-200 bg-white pl-3.5 pr-8 text-sm text-ink-700 transition-colors hover:border-ink-300 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          :class="{ 'border-brand-500 text-brand-700 bg-brand-50/20': dateFieldFilter !== 'createdAt' }"
          aria-label="Lọc theo mốc thời gian"
        >
          <option value="createdAt">Theo ngày tạo</option>
          <option value="scheduledAt">Theo lịch hẹn</option>
        </select>
        <ChevronDown :size="15" class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-400" aria-hidden="true" />
      </div>

      <!-- 5. Date range filter picker -->
      <div ref="datePickerRef" class="relative">
        <button
          type="button"
          class="inline-flex h-10 items-center gap-2 rounded-xl border border-ink-200 bg-white px-3.5 text-sm text-ink-700 transition-colors hover:border-ink-300 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          :class="{ 'border-brand-500 text-brand-700 bg-brand-50/20': activeDatePreset !== 'ALL' }"
          aria-label="Chọn khoảng thời gian"
          @click.stop="toggleDatePicker"
        >
          <Calendar :size="15" class="text-ink-400" aria-hidden="true" />
          <span class="max-w-[160px] truncate">{{ dateRangeLabel }}</span>
          <ChevronDown
            :size="14"
            class="text-ink-400 transition-transform duration-200"
            :class="{ 'rotate-180': isDatePickerOpen }"
            aria-hidden="true"
          />
        </button>

        <!-- Date picker popover dropdown -->
        <div
          v-if="isDatePickerOpen"
          class="absolute left-0 top-full z-30 mt-1.5 w-72 rounded-2xl border border-ink-200/90 bg-white p-3.5 shadow-xl"
          @click.stop
        >
          <div class="mb-2 px-1 text-xs font-semibold text-ink-500">Khoảng thời gian nhanh</div>
          <div class="mb-3 grid grid-cols-2 gap-1.5">
            <button
              v-for="preset in datePresets"
              :key="preset.value"
              type="button"
              class="rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors"
              :class="activeDatePreset === preset.value ? 'bg-brand-50 text-brand-700 font-semibold' : 'text-ink-700 hover:bg-ink-50'"
              @click="selectDatePreset(preset.value)"
            >
              {{ preset.label }}
            </button>
          </div>

          <p v-if="dateFieldFilter === 'scheduledAt'" class="mb-2.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-ink-500">
            Chỉ gồm các đơn đã có lịch hẹn.
          </p>

          <div class="border-t border-ink-100 pt-3">
            <div class="mb-2 px-1 text-xs font-semibold text-ink-500">Tùy chọn ngày</div>
            <div class="space-y-2">
              <div>
                <label class="mb-1 block text-[11px] font-medium text-ink-500">Từ ngày</label>
                <input
                  v-model="draftDateFrom"
                  type="date"
                  aria-label="Từ ngày"
                  class="h-8 w-full rounded-lg border border-ink-200 bg-white px-2.5 text-xs text-ink-800 transition-colors focus:border-brand-500 focus:outline-none"
                />
              </div>
              <div>
                <label class="mb-1 block text-[11px] font-medium text-ink-500">Đến ngày</label>
                <input
                  v-model="draftDateTo"
                  type="date"
                  aria-label="Đến ngày"
                  class="h-8 w-full rounded-lg border border-ink-200 bg-white px-2.5 text-xs text-ink-800 transition-colors focus:border-brand-500 focus:outline-none"
                />
              </div>
              <p v-if="dateValidationError" role="alert" data-testid="date-filter-error" class="text-xs font-medium text-danger-600">
                {{ dateValidationError }}
              </p>
              <div class="flex items-center justify-between pt-1">
                <button
                  type="button"
                  class="rounded-lg px-2 py-1 text-xs text-ink-500 transition-colors hover:bg-ink-50 hover:text-ink-800"
                  @click="clearDateFilter"
                >
                  Xóa lọc
                </button>
                <button
                  type="button"
                  class="rounded-lg bg-brand-600 px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-brand-700"
                  @click="applyCustomDate"
                >
                  Áp dụng
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Reset button -->
      <button
        v-if="hasFilters"
        type="button"
        class="inline-flex h-10 items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3 text-xs font-medium text-ink-600 transition-colors hover:bg-ink-50 hover:text-ink-900"
        @click="resetFilters"
      >
        <RotateCcw :size="14" aria-hidden="true" />
        Đặt lại
      </button>

      <!-- 5. Export button (text search only: the phone lookup is never exported) -->
      <button
        v-if="searchMode === 'text'"
        type="button"
        data-testid="orders-export"
        :disabled="exporting || effectiveDeniedState !== 'none' || isDateRangeReversed || Boolean(loadError) || orders.length === 0"
        class="ml-auto inline-flex h-10 items-center gap-2 rounded-xl border border-brand-200 bg-brand-50/50 px-3.5 text-sm font-medium text-brand-700 transition-colors hover:border-brand-300 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50"
        :title="exporting ? 'Đang xuất…' : 'Xuất mọi đơn theo bộ lọc ra file Excel (CSV chuẩn UTF-8)'"
        @click="exportToCsv"
      >
        <FileSpreadsheet :size="16" class="text-brand-600" aria-hidden="true" />
        Xuất dữ liệu
      </button>
    </section>

    <!-- Denied / Unauthenticated State -->
    <div
      v-if="effectiveDeniedState !== 'none'"
      :data-testid="effectiveDeniedState === 'unauthenticated' ? 'orders-session-expired' : 'orders-access-denied'"
      role="alert"
      class="rounded-2xl border border-danger-200 bg-danger-50 px-5 py-4 text-sm text-danger-700"
    >
      {{
        effectiveDeniedState === 'unauthenticated'
          ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
          : 'Bạn không có quyền xem nội dung này.'
      }}
    </div>

    <!-- Invalid Date Range State -->
    <div
      v-else-if="isDateRangeReversed"
      data-testid="orders-invalid-date-range"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning-200 bg-warning-50 px-5 py-4 text-sm text-warning-800"
    >
      <span>Từ ngày không được lớn hơn đến ngày.</span>
      <button
        type="button"
        class="rounded-lg border border-warning-300 bg-white px-3 py-1.5 text-xs font-medium text-warning-800 transition-colors hover:bg-warning-100"
        @click="clearDateFilter"
      >
        Xóa lọc ngày
      </button>
    </div>

    <OrderPhoneLookup v-else-if="searchMode === 'phone'" :filter="phoneLookupFilter" />

    <!-- Error State -->
    <ConsoleLoadError v-else-if="loadError" class="animate-slide-up" @retry="loadOrders" />

    <!-- D. Bảng danh sách đơn (Table) -->
    <div
      v-else
      class="animate-slide-up-delay-3 relative z-10 overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-xs transition-opacity duration-150"
      :class="{ 'opacity-60': changingPage }"
    >
      <div class="overflow-x-auto">
        <table class="w-full text-left text-sm">
          <thead>
            <tr class="border-b border-ink-100/90 bg-slate-50/70">
              <th scope="col" class="whitespace-nowrap px-3.5 py-3 text-xs font-semibold text-ink-500 first:pl-5">
                Mã đơn
              </th>
              <th scope="col" class="whitespace-nowrap px-3.5 py-3 text-xs font-semibold text-ink-500">
                Dịch vụ
              </th>
              <th scope="col" class="whitespace-nowrap px-3.5 py-3 text-xs font-semibold text-ink-500">
                Khách hàng
              </th>
              <th scope="col" class="whitespace-nowrap px-3.5 py-3 text-xs font-semibold text-ink-500">
                Kỹ thuật viên
              </th>
              <th scope="col" class="whitespace-nowrap px-3.5 py-3 text-xs font-semibold text-ink-500">
                Tổng tiền
              </th>
              <th scope="col" class="whitespace-nowrap px-3.5 py-3 text-xs font-semibold text-ink-500">
                Trạng thái
              </th>
              <th scope="col" class="whitespace-nowrap px-3.5 py-3 text-right text-xs font-semibold text-ink-500 last:pr-5">
                Thao tác
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-ink-100/80">
            <!-- Loading Skeleton Rows -->
            <template v-if="loading && orders.length === 0">
              <tr v-for="i in 5" :key="'skel-' + i">
                <td colspan="7" class="px-5 py-4">
                  <div class="flex items-center gap-4">
                    <div class="h-4 w-28 animate-pulse rounded bg-ink-100"></div>
                    <div class="h-4 w-40 animate-pulse rounded bg-ink-100"></div>
                    <div class="h-4 w-32 animate-pulse rounded bg-ink-100"></div>
                    <div class="h-4 w-24 animate-pulse rounded bg-ink-100"></div>
                  </div>
                </td>
              </tr>
            </template>

            <!-- Empty Rows State -->
            <tr v-else-if="orders.length === 0">
              <td colspan="7" class="px-5 py-12 text-center text-sm text-ink-500">
                Không có đơn nào phù hợp.
              </td>
            </tr>

            <!-- Data Rows -->
            <tr
              v-for="row in orders"
              v-else
              :key="row.id"
              class="cursor-pointer align-middle transition-colors duration-150 hover:bg-slate-50/70"
              data-testid="console-order-row"
              @click="openRow($event, row.id)"
            >
              <!-- 1. Mã đơn -->
              <td class="whitespace-nowrap px-3.5 py-3.5 first:pl-5">
                <router-link
                  :to="`/console/orders/${row.id}`"
                  class="block font-num text-sm font-semibold text-brand-600 transition-colors hover:underline"
                >
                  {{ row.code }}
                </router-link>
                <div class="mt-0.5 font-num text-xs text-ink-400">
                  {{ vnDateString(row.createdAt) }}
                </div>
              </td>

              <!-- 2. Dịch vụ (Đồng bộ icon/artwork sửa thiết bị chuẩn của khách hàng) -->
              <td class="px-3.5 py-3.5">
                <div class="flex items-center gap-2.5">
                  <div
                    class="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-blue-100/80 bg-blue-50/50 p-1"
                  >
                    <img
                      v-if="!artworkErrors[row.id]"
                      :src="getServiceArtworkUrl({ name: row.serviceName })"
                      :alt="row.serviceName"
                      class="h-full w-full object-contain select-none pointer-events-none"
                      loading="lazy"
                      @error="onArtworkError(row.id)"
                    />
                    <component
                      v-else
                      :is="categoryIcon({ name: row.serviceName })"
                      :size="18"
                      class="text-brand-600"
                      aria-hidden="true"
                    />
                  </div>
                  <div class="min-w-0 max-w-[150px] lg:max-w-[170px] xl:max-w-[190px]">
                    <div class="truncate text-sm font-medium text-ink-900" :title="row.serviceName">
                      {{ row.serviceName }}
                    </div>
                    <div class="mt-0.5 truncate text-xs text-ink-400" :title="row.addressSummary">
                      {{ row.addressSummary }}
                    </div>
                  </div>
                </div>
              </td>

              <!-- 3. Khách hàng -->
              <td class="whitespace-nowrap px-3.5 py-3.5">
                <div class="flex items-center gap-2.5">
                  <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-700">
                    {{ getCustomerInitial(row.customerName) }}
                  </div>
                  <div class="min-w-0 max-w-[110px] lg:max-w-[130px]">
                    <div class="truncate text-sm font-medium text-ink-900" :title="row.customerName">
                      {{ row.customerName }}
                    </div>
                    <div class="mt-0.5 font-num text-xs text-ink-400">
                      {{ formatPhone(row.customerPhone) }}
                    </div>
                  </div>
                </div>
              </td>

              <!-- 4. Kỹ thuật viên -->
              <td class="whitespace-nowrap px-3.5 py-3.5">
                <div v-if="row.technician" class="flex items-center gap-2.5">
                  <div class="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-slate-100 text-xs font-medium text-slate-700">
                    <img
                      v-if="row.technician.avatarUrl"
                      :src="row.technician.avatarUrl"
                      :alt="row.technician.fullName"
                      class="h-full w-full object-cover"
                    />
                    <User v-else :size="15" class="text-slate-500" aria-hidden="true" />
                  </div>
                  <div class="min-w-0 max-w-[120px] lg:max-w-[130px]">
                    <div class="truncate text-sm font-medium text-ink-900" :title="formatTechInfo(row.technician)?.name">
                      {{ formatTechInfo(row.technician)?.name }}
                    </div>
                    <div class="mt-0.5 truncate font-num text-xs text-ink-400" :title="formatTechInfo(row.technician)?.code">
                      {{ formatTechInfo(row.technician)?.code }}
                    </div>
                  </div>
                </div>
                <div v-else class="pl-1 text-sm font-medium text-ink-400" aria-label="Chưa phân công" title="Chưa phân công">
                  —
                </div>
              </td>

              <!-- 5. Tổng tiền -->
              <td class="whitespace-nowrap px-3.5 py-3.5 font-num text-sm font-semibold text-ink-900">
                {{ formatCurrencyClean(row.grandTotal) }}
              </td>

              <!-- 6. Trạng thái -->
              <td class="whitespace-nowrap px-3.5 py-3.5">
                <span
                  v-if="row.workStopped === true && row.operationalDisposition === 'STOPPED'"
                  class="inline-flex items-center gap-1.5 rounded-full border border-amber-200/60 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800"
                  data-testid="console-order-stopped"
                >
                  <span class="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true"></span>
                  Đã dừng sửa – cần đối soát
                </span>
                <span
                  v-else-if="row.status === 'COMPLETED' || row.status === 'completed'"
                  class="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700"
                >
                  <span class="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true"></span>
                  Hoàn thành
                </span>
                <span
                  v-else-if="row.status === 'CANCELLED' || row.status === 'cancelled'"
                  class="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600"
                >
                  <span class="h-1.5 w-1.5 rounded-full bg-slate-400" aria-hidden="true"></span>
                  Đã hủy
                </span>
                <span
                  v-else-if="row.status === 'UNDER_REPAIR' || row.status === 'under_repair'"
                  class="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700"
                >
                  <span class="h-1.5 w-1.5 rounded-full bg-blue-500" aria-hidden="true"></span>
                  Đang sửa chữa
                </span>
                <span
                  v-else-if="row.status === 'EN_ROUTE' || row.status === 'en_route'"
                  class="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700"
                >
                  <span class="h-1.5 w-1.5 rounded-full bg-indigo-500" aria-hidden="true"></span>
                  Đang di chuyển
                </span>
                <span
                  v-else
                  class="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700"
                >
                  <span class="h-1.5 w-1.5 rounded-full bg-sky-500" aria-hidden="true"></span>
                  Đã nhận đơn
                </span>
              </td>

              <!-- 7. Thao tác -->
              <td class="whitespace-nowrap px-3.5 py-3.5 text-right last:pr-5">
                <div class="flex items-center justify-end gap-1">
                  <!-- View detail action -->
                  <router-link
                    :to="`/console/orders/${row.id}`"
                    class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-slate-100 hover:text-ink-900"
                    title="Xem chi tiết"
                    aria-label="Xem chi tiết"
                  >
                    <Eye :size="16" aria-hidden="true" />
                  </router-link>

                  <!-- More menu action -->
                  <div class="relative">
                    <button
                      type="button"
                      class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-slate-100 hover:text-ink-900"
                      title="Thao tác khác"
                      aria-label="Thao tác khác"
                      @click.stop="toggleMenu(row.id)"
                    >
                      <MoreHorizontal :size="16" aria-hidden="true" />
                    </button>

                    <!-- Dropdown popover -->
                    <div
                      v-if="activeMenuId === row.id"
                      class="absolute right-0 top-full z-20 mt-1 w-48 rounded-xl border border-ink-200/90 bg-white py-1.5 shadow-lg"
                    >
                      <router-link
                        :to="`/console/orders/${row.id}`"
                        class="flex w-full items-center gap-2 px-3.5 py-2 text-xs font-medium text-ink-700 transition-colors hover:bg-ink-50 hover:text-ink-900"
                        @click="activeMenuId = null"
                      >
                        <Eye :size="14" class="text-ink-400" aria-hidden="true" />
                        Xem chi tiết đơn
                      </router-link>
                      <router-link
                        :to="{ path: '/console/support', query: { serviceOrderId: row.id } }"
                        class="flex w-full items-center gap-2 px-3.5 py-2 text-xs font-medium text-ink-700 transition-colors hover:bg-ink-50 hover:text-ink-900"
                        @click="activeMenuId = null"
                      >
                        <LifeBuoy :size="14" class="text-ink-400" aria-hidden="true" />
                        Yêu cầu hỗ trợ của đơn
                      </router-link>
                    </div>
                  </div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- E. Phân trang (Pagination) -->
    <div
      v-if="searchMode === 'text' && effectiveDeniedState === 'none' && !isDateRangeReversed && !loadError && total != null && total > 0"
      class="flex flex-wrap items-center justify-between gap-4 pt-2 text-sm text-ink-600"
    >
      <!-- Summary label on left -->
      <div class="text-sm text-ink-500">
        Hiển thị <span class="font-num font-medium text-ink-700">{{ paginationRange }}</span> trong <span class="font-num font-medium text-ink-700">{{ total }}</span> đơn
        <span class="sr-only" data-testid="pagination-summary">{{ pageRangeLabel(page, PAGE_SIZE, total ?? 0) }}</span>
      </div>

      <!-- Pager buttons on right -->
      <nav
        v-if="totalPagesCount > 1"
        class="flex items-center gap-1.5"
        aria-label="Phân trang"
        data-testid="pagination"
      >
        <!-- Previous Page -->
        <button
          type="button"
          class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-ink-200 bg-white text-ink-600 transition-colors hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-40"
          aria-label="Trang trước"
          :disabled="loading || page <= 1"
          data-testid="pagination-prev"
          @click="goToPage(page - 1)"
          @pointerenter="prefetch(page - 1)"
        >
          <ChevronLeft :size="16" aria-hidden="true" />
        </button>

        <!-- Page numbers -->
        <template v-for="(item, idx) in paginationItems" :key="item === 'gap' ? `gap-${idx}` : item">
          <span v-if="item === 'gap'" class="px-1 text-ink-400" aria-hidden="true">…</span>
          <button
            v-else
            type="button"
            class="inline-flex h-8 w-8 items-center justify-center rounded-lg font-num text-xs font-medium transition-colors"
            :class="item === page ? 'bg-brand-600 text-white shadow-xs' : 'border border-ink-200 bg-white text-ink-700 hover:bg-ink-50'"
            :aria-label="`Trang ${item}`"
            :aria-current="item === page ? 'page' : undefined"
            :disabled="loading && item !== page"
            :data-testid="`pagination-page-${item}`"
            @click="goToPage(item)"
            @pointerenter="prefetch(item)"
          >
            {{ item }}
          </button>
        </template>

        <!-- Next Page -->
        <button
          type="button"
          class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-ink-200 bg-white text-ink-600 transition-colors hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-40"
          aria-label="Trang sau"
          :disabled="loading || page >= totalPagesCount"
          data-testid="pagination-next"
          @click="goToPage(page + 1)"
          @pointerenter="prefetch(page + 1)"
        >
          <ChevronRight :size="16" aria-hidden="true" />
        </button>
      </nav>
    </div>
  </div>
</template>
