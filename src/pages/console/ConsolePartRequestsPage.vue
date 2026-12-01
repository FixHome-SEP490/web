<script setup lang="ts">
import { displayPartRequestStatus, isW3Delivery } from '../../utils/w3-delivery-stage';
import { ref, onMounted, onUnmounted, computed, watch } from 'vue';
import QRCode from 'qrcode';
import { useAuthStore } from '../../stores/auth';
import {
  Boxes,
  Package,
  Truck,
  ArrowLeftRight,
  CheckCircle2,
  Check,
  Flag,
  Search,
  Calendar,
  Layers,
  SlidersHorizontal,
  Warehouse as WarehouseIcon,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ExternalLink,
  Info,
  MapPin,
  Route,
  Camera,
  Copy,
  X,
} from 'lucide-vue-next';
import { FhMoney, FhButton, FhConfirmDialog } from '../../components';
import ShippingShareBreakdown from '../../components/ShippingShareBreakdown.vue';
import DeliveryOperationsPanel from '../../components/DeliveryOperationsPanel.vue';
import DeliveryTermsPanel from '../../components/DeliveryTermsPanel.vue';
import { isDeliveryPhysicalRequestId } from '../../api/w3-delivery-physical.api';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleStatCard, { type ConsoleStatTone } from '../../components/console/ConsoleStatCard.vue';
import ConsoleTitleArtwork from '../../components/console/ConsoleTitleArtwork.vue';
import ConsoleMoreMenu from '../../components/console/ConsoleMoreMenu.vue';
import ConsoleMenuItem from '../../components/console/ConsoleMenuItem.vue';
import {
  partRequestsApi,
  type WarehouseAllocation,
  type PartRequest,
  type PartRequestItem,
  type PartRequestStatus,
  type PartRequestType,
  type FulfillmentMethod,
  type PartCustodyReturnRecord,
  isPartReturnsUnavailableError,
} from '../../api/part-requests.api';
import { warehousesApi, type Warehouse } from '../../api/warehouses.api';
import { vnDateString, vnDateTimeString, vnDayKey, vnKeyAndClockToDate, vnTimeString } from '../../utils/vn-time';
import { userFacingError } from '../../utils/user-facing-error';
import { partCustodyQuantities } from '../../utils/part-custody-quantities';
import { faultyBucket } from '../../utils/warranty-claim';
import { usePartReturnsRefresh } from '../../composables/usePartReturnsRefresh';
import { onResync, whileOffline } from '../../services/live-updates';
import { eventsTouch, onAnyOrderChange } from '../../services/order-change-bus';
import { chatSocketService } from '../../services/chat-socket.service';
import { canConfirmWarehouseHandover, warehouseDistanceSummary, warehouseIssuedTokenSlot, warehouseQrAction, warehouseQrOpen } from '../../utils/warehouse-fulfillment';

const auth = useAuthStore();
const canOperate = computed(() => auth.hasRole('SERVICE_MANAGER'));

const page = ref(1);
const pageSize = 20;
const loadError = ref(false);
let loadVersion = 0;
const qrImage = ref('');
const loading = ref(true);
const actionLoading = ref(false);
const requests = ref<PartRequest[]>([]);
const totalCount = ref(0);
const totalPages = computed(() => Math.max(1, Math.ceil(totalCount.value / pageSize)));
const searchQuery = ref('');
const statusFilter = ref('ALL');
const typeFilter = ref('ALL');
const fulfillmentFilter = ref('ALL');
const dateFilter = ref<'ALL' | 'today' | '7days' | '30days'>('ALL');
const warehouseFilter = ref('ALL');
const warehousesList = ref<Warehouse[]>([]);
const sortOrder = ref<'newest' | 'oldest'>('newest');

const qrModalRequest = ref<PartRequest | null>(null);
const deliveryHasQuote = ref<Record<string, boolean>>({});
const deliveryFeeDraft = ref<Record<string, string>>({});
const deliveryNoteDraft = ref<Record<string, string>>({});
const deliveryCourierDraft = ref<Record<string, string>>({});
const deliveryDispatchFiles = ref<Record<string, File | null>>({});
const deliveryQrImages = ref<Record<string, string>>({});
const deliveryPhotoUrls = ref<Record<string, string>>({});

const selectedId = ref<string | null>(null);
const selected = computed(() => requests.value.find((row) => row.id === selectedId.value) ?? requests.value[0] ?? null);
const detailPane = ref<HTMLElement | null>(null);

watch(
  () => selected.value?.id,
  () => {
    if (typeof window !== 'undefined' && detailPane.value) {
      detailPane.value.scrollTop = 0;
    }
    const row = selected.value;
    if (row && row.fulfillmentMethod === 'delivery' && !isW3Delivery(row)) {
      if (deliveryFeeDraft.value[row.id] === undefined) {
        deliveryFeeDraft.value[row.id] = String(row.deliveryProposedShippingFee ?? row.shippingFee ?? 0);
      }
      if (row.qrToken && !deliveryQrImages.value[row.id]) {
        void renderDeliveryQr(row.id, row.qrToken);
      }
    }
  },
  { immediate: true },
);

function selectRequest(row: PartRequest) {
  selectedId.value = row.id;
  if (typeof window === 'undefined') return;
  requestAnimationFrame(() => {
    if (window.matchMedia?.('(max-width: 1023px)').matches) {
      detailPane.value?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    } else if (detailPane.value) {
      detailPane.value.scrollTop = 0;
      const rect = detailPane.value.getBoundingClientRect();
      if (rect.top < 80) {
        window.scrollBy({ top: rect.top - 80, behavior: 'smooth' });
      }
    }
  });
}

const itemsSummary = (row: PartRequest) => {
  const items = row.items || [];
  if (!items.length) return 'Chưa có linh kiện';
  const first = `${items[0].partNameSnapshot} x ${items[0].quantity}`;
  return items.length > 1 ? `${first} và ${items.length - 1} linh kiện khác` : first;
};

const warehouseLabel = (row: PartRequest) => {
  const allocation = allocationFor(row);
  return allocation?.mode === 'warehouse' && allocation.warehouseName ? allocation.warehouseName : '';
};

const cancelTarget = ref<PartRequest | null>(null);
const copiedToken = ref(false);
const copiedInline = ref<string | null>(null);
const allocations = ref<Record<string, WarehouseAllocation | null>>({});
const allocationLoading = ref<Record<string, boolean>>({});
const allocationErrors = ref<Record<string, string>>({});
const warehouseTokens = ref<Record<string, { pickup: string | null; receipt: string | null }>>({});
const warehouseQrImages = ref<Record<string, { pickup: string; receipt: string }>>({});
const handoverTarget = ref<PartRequest | null>(null);

const returnsWaiting = ref<number | null>(null);
const returnsWaitingError = ref(false);
let returnsWaitingVersion = 0;
const loadReturnsWaiting = async () => {
  const version = ++returnsWaitingVersion;
  if (!canOperate.value) { returnsWaiting.value = null; returnsWaitingError.value = false; return; }
  try {
    const rows = await partRequestsApi.getPendingReturns();
    if (version !== returnsWaitingVersion || !canOperate.value) return;
    returnsWaitingError.value = false;
    returnsWaiting.value = rows.filter((row) => row.declaredQty - row.managerAcceptedQty > 0 && row.outstandingQty > 0).length;
  } catch (err) {
    if (version !== returnsWaitingVersion || !canOperate.value) return;
    returnsWaitingError.value = !isPartReturnsUnavailableError(err);
  }
};

type CustodyRead = { rows: PartCustodyReturnRecord[]; state: 'loading' | 'ready' | 'error' | 'unavailable' };
const custodyByOrder = ref<Record<string, CustodyRead>>({});
let custodyReadVersion = 0;

async function loadVisibleCustody(rows: PartRequest[], pageVersion: number) {
  const version = ++custodyReadVersion;
  if (!canOperate.value) { custodyByOrder.value = {}; return; }
  const ids = [...new Set(rows.slice(0, pageSize)
    .filter(row => ['received', 'completed'].includes(row.status.toLowerCase()) && row.items.some(item => item.partSource === 'fixhome'))
    .map(row => row.serviceOrderId).filter(Boolean))];
  custodyByOrder.value = Object.fromEntries(ids.map(id => [id, custodyByOrder.value[id] ?? { rows: [], state: 'loading' as const }]));
  const current = () => version === custodyReadVersion && pageVersion === loadVersion && canOperate.value;
  if (!ids.length) return;
  try {
    const byOrder = await partRequestsApi.getReturnsByOrderIds(ids);
    if (current()) for (const id of ids) custodyByOrder.value[id] = { rows: byOrder[id] ?? [], state: 'ready' };
  } catch (err) {
    const state = isPartReturnsUnavailableError(err) ? 'unavailable' as const : 'error' as const;
    if (current()) for (const id of ids) custodyByOrder.value[id] = { rows: [], state };
  }
}

function custodyFor(request: PartRequest, itemId: string) {
  return custodyByOrder.value[request.serviceOrderId]?.rows.find(row => row.partRequestId === request.id && row.partRequestItemId === itemId);
}

function custodyReadLabel(request: PartRequest) {
  const state = custodyByOrder.value[request.serviceOrderId]?.state;
  return state === 'loading' ? 'Đang đọc số thực dùng…' : state === 'error' ? 'Chưa tải được số thực dùng' : 'Chưa có số lượng thực dùng chi tiết';
}

watch(qrModalRequest, async (request) => {
  qrImage.value = '';
  if (!request?.qrToken) return;
  try {
    const data = await QRCode.toDataURL(request.qrToken, { width: 220 });
    if (qrModalRequest.value?.qrToken === request.qrToken) qrImage.value = data;
  } catch { showToast('error', 'Chưa tạo được mã QR. Hãy dùng mã bàn giao bên dưới.'); }
});

const toastMessage = ref<{ type: 'success' | 'error'; text: string } | null>(null);

const showToast = (type: 'success' | 'error', text: string) => {
  toastMessage.value = { type, text };
  setTimeout(() => {
    if (toastMessage.value?.text === text) {
      toastMessage.value = null;
    }
  }, 4000);
};

const serverStatusCounts = ref<Record<string, number> | null>(null);
const cachedAllTotal = ref(0);

const allStatusTotalCount = computed(() => {
  const counts = serverStatusCounts.value;
  if (counts) {
    const sum = Object.values(counts).reduce((acc, n) => acc + Number(n || 0), 0);
    if (sum > 0 || statusFilter.value !== 'ALL') return sum;
  }
  return cachedAllTotal.value || totalCount.value;
});

const stats = computed(() => {
  const reqs = requests.value;
  const counts = serverStatusCounts.value;
  const count = (status: string) => counts ? (counts[status] ?? 0) : reqs.filter((r) => displayPartRequestStatus(r).toLowerCase() === status).length;
  return [
    { key: 'all', label: 'Tổng yêu cầu', value: allStatusTotalCount.value, statusValue: 'ALL' },
    { key: 'requested', label: 'Chờ chuẩn bị', value: count('requested'), statusValue: 'REQUESTED' },
    { key: 'ready', label: 'Sẵn sàng', value: count('ready'), statusValue: 'READY' },
    { key: 'delivering', label: 'Đang giao', value: count('delivering'), statusValue: 'DELIVERING' },
    { key: 'received', label: 'Đã bàn giao', value: count('received'), statusValue: 'RECEIVED' },
    { key: 'completed', label: 'Hoàn tất', value: count('completed'), statusValue: 'COMPLETED' },
  ];
});

function statIcon(key: string) {
  switch (key) {
    case 'all': return Boxes;
    case 'requested': return Package;
    case 'ready': return Truck;
    case 'delivering': return ArrowLeftRight;
    case 'received': return CheckCircle2;
    case 'completed': return Flag;
    default: return Package;
  }
}

function statTone(key: string): ConsoleStatTone {
  switch (key) {
    case 'all': return 'brand';
    case 'requested': return 'warning';
    case 'ready': return 'info';
    case 'delivering': return 'brand';
    case 'received': return 'success';
    case 'completed': return 'brand';
    default: return 'neutral';
  }
}

const setStatusFilter = (val: string) => {
  statusFilter.value = val;
};

const loadData = async (options: { silent?: boolean } = {}) => {
  const version = ++loadVersion;
  if (!options.silent) {
    loading.value = true;
    loadError.value = false;
  }
  try {
    const getRequests = canOperate.value ? partRequestsApi.getWarehouseTasks : partRequestsApi.getAll;
    const res = await getRequests({
      status: statusFilter.value !== 'ALL' ? statusFilter.value.toLowerCase() as PartRequestStatus : undefined,
      requestType: typeFilter.value !== 'ALL' ? typeFilter.value.toLowerCase() as PartRequestType : undefined,
      fulfillmentMethod: fulfillmentFilter.value !== 'ALL' ? fulfillmentFilter.value.toLowerCase() as FulfillmentMethod : undefined,
      createdFrom: dateFilter.value === 'ALL' ? undefined : (dateFilter.value === 'today' ? vnKeyAndClockToDate(vnDayKey(), 0, 0) : new Date(Date.now() - (dateFilter.value === '7days' ? 7 : 30) * 86400000)).toISOString(),
      search: searchQuery.value.trim() || undefined,
      page: page.value,
      pageSize,
    });
    if (version !== loadVersion) return;
    requests.value = res.data;
    totalCount.value = res.total;
    if (statusFilter.value === 'ALL') cachedAllTotal.value = res.total;
    serverStatusCounts.value = res.statusCounts;
    await loadWarehouseAllocations(res.data, version);
    void loadVisibleCustody(res.data, version);
  } catch {
    if (version !== loadVersion) return;
    if (!options.silent) {
      requests.value = [];
      loadError.value = true;
    }
  } finally {
    if (version === loadVersion && !options.silent) loading.value = false;
  }
};

async function loadWarehouseAllocations(rows: PartRequest[], version: number) {
  const routed = rows.filter((row) => row.fulfillmentMethod === 'pickup' || (row.fulfillmentMethod === 'delivery' && row.requestType !== 'warranty' && !isW3Delivery(row)));
  const next: Record<string, WarehouseAllocation | null> = {};
  for (const row of routed) if (row.id in allocations.value) next[row.id] = allocations.value[row.id];
  allocations.value = next;
  allocationErrors.value = {};
  for (const row of routed) if (row.warehouseAllocation) allocations.value[row.id] = row.warehouseAllocation;
  const missing = routed.filter((row) => row.warehouseAllocation === undefined);
  for (const row of missing) allocationLoading.value[row.id] = true;
  await Promise.all(missing.map(async (row) => {
    try {
      const allocation = await partRequestsApi.getWarehouseAllocation(row.id);
      if (version === loadVersion) allocations.value[row.id] = allocation;
    } catch (error) {
      if (version === loadVersion) allocationErrors.value[row.id] = userFacingError(error, 'Chưa đọc được tình trạng cấp phát kho.');
    } finally {
      if (version === loadVersion) allocationLoading.value[row.id] = false;
    }
  }));
}

const allocationFor = (request: PartRequest) => allocations.value[request.id] ?? null;
const canPreparePickupQr = (request: PartRequest) => {
  const allocation = allocationFor(request);
  return canOperate.value && warehouseQrOpen(request.status, request.requestType) && !!allocation && allocation.mode === 'warehouse' && !!warehouseQrAction(allocation.status) && allocation.responsibleUserId === auth.user?.id;
};

async function refreshRequestRow(requestId: string) {
  const version = loadVersion;
  try {
    const fresh = await partRequestsApi.getById(requestId);
    if (version !== loadVersion) return;
    const current = requests.value.find((row) => row.id === requestId);
    if (!current) return;
    if (fresh.warehouseAllocation) allocations.value[requestId] = fresh.warehouseAllocation;
    replaceRow({ ...current, ...fresh, warehouseAllocation: fresh.warehouseAllocation ?? current.warehouseAllocation });
  } catch {
    // refresh non-fatal
  }
}

async function renderReceiptQr(requestId: string, token: string) {
  try {
    const image = await QRCode.toDataURL(token, { width: 220 });
    warehouseQrImages.value[requestId] = { pickup: '', receipt: image };
  } catch {
    warehouseQrImages.value[requestId] = { pickup: '', receipt: '' };
  }
}

async function renderDeliveryQr(requestId: string, token: string) {
  try {
    deliveryQrImages.value[requestId] = await QRCode.toDataURL(token, { width: 220 });
  } catch {
    deliveryQrImages.value[requestId] = '';
  }
}

const canOperateDelivery = (request: PartRequest) => {
  if (!canOperate.value || request.fulfillmentMethod !== 'delivery' || request.requestType === 'warranty' || isW3Delivery(request)) return false;
  const allocation = allocationFor(request);
  if (allocation?.mode === 'warehouse' && allocation.warehouseId) {
    return allocation.responsibleUserId === auth.user?.id;
  }
  return true;
};

async function submitDeliveryFeeAdjustment(request: PartRequest) {
  if (!canOperateDelivery(request) || actionLoading.value) return;
  const raw = String(deliveryFeeDraft.value[request.id] ?? '').trim();
  const parsed = Number(raw);
  if (!/^(0|[1-9]\d*)$/.test(raw) || !Number.isSafeInteger(parsed) || parsed < 0) {
    showToast('error', 'Nhập phí giao hàng hợp lệ (số nguyên >= 0 VND).');
    return;
  }
  actionLoading.value = true;
  try {
    const updated = await partRequestsApi.adjustDeliveryFee(request.id, {
      shippingFee: parsed,
      note: deliveryNoteDraft.value[request.id]?.trim() || undefined,
    });
    replaceRow({ ...request, ...updated, warehouseAllocation: request.warehouseAllocation });
    showToast('success', 'Đã gửi đề xuất điều chỉnh phí giao hàng cho Khách hàng và Kỹ thuật viên.');
  } catch (error) {
    showToast('error', userFacingError(error, 'Chưa cập nhật được phí giao hàng.'));
  } finally {
    actionLoading.value = false;
  }
}

async function handlePrepareDelivery(request: PartRequest) {
  if (!canOperateDelivery(request) || actionLoading.value) return;
  actionLoading.value = true;
  try {
    const result = await partRequestsApi.prepareDelivery(request.id, { idempotencyKey: crypto.randomUUID() });
    if (result.allocation) allocations.value[request.id] = result.allocation;
    replaceRow({ ...request, ...result.request, warehouseAllocation: result.allocation ?? request.warehouseAllocation });
    if (result.qrToken) await renderDeliveryQr(request.id, result.qrToken);
    showToast('success', 'Đã chuẩn bị xong và tạo mã QR dán đơn. Khi bàn giao giao hàng, chụp/tải ảnh xác thực để chuyển Đang giao.');
  } catch (error) {
    showToast('error', userFacingError(error, 'Chưa chuẩn bị được đơn giao linh kiện.'));
  } finally {
    actionLoading.value = false;
  }
}

async function handleRotateDeliveryQr(request: PartRequest) {
  if (!canOperateDelivery(request) || actionLoading.value) return;
  actionLoading.value = true;
  try {
    const updated = await partRequestsApi.regenerateQr(request.id);
    replaceRow({ ...request, ...updated, warehouseAllocation: request.warehouseAllocation });
    if (updated.qrToken) await renderDeliveryQr(request.id, updated.qrToken);
    showToast('success', 'Đã tạo lại mã QR dán đơn mới. Mã cũ không còn hiệu lực.');
  } catch (error) {
    showToast('error', userFacingError(error, 'Chưa tạo lại được mã QR dán đơn.'));
  } finally {
    actionLoading.value = false;
  }
}

function onDeliveryFileSelected(requestId: string, event: Event) {
  const input = event.target as HTMLInputElement;
  deliveryDispatchFiles.value[requestId] = input.files?.[0] ?? null;
}

async function handleDispatchDelivery(request: PartRequest) {
  if (!canOperateDelivery(request) || actionLoading.value) return;
  const file = deliveryDispatchFiles.value[request.id];
  if (!file) {
    showToast('error', 'Vui lòng chụp hoặc chọn ảnh xác thực trước khi chuyển sang Đang giao.');
    return;
  }
  actionLoading.value = true;
  try {
    const result = await partRequestsApi.dispatchDelivery(request.id, {
      file,
      idempotencyKey: crypto.randomUUID(),
      courierReference: deliveryCourierDraft.value[request.id]?.trim() || undefined,
    });
    if (result.allocation) allocations.value[request.id] = result.allocation;
    replaceRow({ ...request, ...result.request, warehouseAllocation: result.allocation ?? request.warehouseAllocation });
    deliveryDispatchFiles.value[request.id] = null;
    showToast('success', 'Đã xác nhận đang giao hàng kèm ảnh xác thực và xuất tồn kho.');
  } catch (error) {
    showToast('error', userFacingError(error, 'Chưa chuyển sang trạng thái đang giao được.'));
  } finally {
    actionLoading.value = false;
  }
}

async function loadDeliveryDispatchPhoto(request: PartRequest) {
  try {
    const res = await partRequestsApi.getDeliveryDispatchPhoto(request.id);
    deliveryPhotoUrls.value[request.id] = res.url;
  } catch (error) {
    showToast('error', userFacingError(error, 'Chưa tải được ảnh xác thực giao hàng.'));
  }
}

async function prepareWarehouseQr(request: PartRequest) {
  if (!canPreparePickupQr(request) || actionLoading.value) return;
  actionLoading.value = true;
  const before = allocationFor(request);
  let result: Awaited<ReturnType<typeof partRequestsApi.prepareWarehouseQr>>;
  try {
    result = await partRequestsApi.prepareWarehouseQr(request.id, { idempotencyKey: crypto.randomUUID() });
  } catch (error) {
    const actual = await partRequestsApi.getWarehouseAllocation(request.id).catch(() => null);
    if (actual) allocations.value[request.id] = actual;
    const rotated = !!actual && (actual.status !== before?.status || (actual.tokenVersion ?? 0) !== (before?.tokenVersion ?? 0));
    if (rotated) {
      warehouseTokens.value[request.id] = { pickup: null, receipt: null };
      allocationErrors.value[request.id] = '';
      showToast('error', 'Kho đã tạo mã mới nhưng câu trả lời không về tới trình duyệt. Mã chỉ hiển thị một lần; khi cần thì bấm tạo mã lần nữa, mã vừa tạo sẽ hết hiệu lực.');
    } else {
      const message = userFacingError(error, 'Chưa chuẩn bị được thao tác tại kho.');
      allocationErrors.value[request.id] = message;
      showToast('error', message);
    }
    actionLoading.value = false;
    return;
  }
  allocations.value[request.id] = result.allocation;
  allocationErrors.value[request.id] = '';
  const receipt = warehouseIssuedTokenSlot(result.allocation?.status) === 'receipt';
  // Keep Pickup Token strictly internal in memory; never render/expose it as a QR to give to the technician.
  warehouseTokens.value[request.id] = receipt ? { pickup: null, receipt: result.qrToken } : { pickup: result.qrToken, receipt: null };
  warehouseQrImages.value[request.id] = { pickup: '', receipt: '' };
  actionLoading.value = false;
  void refreshRequestRow(request.id);
  if (!result.qrToken) {
    showToast('error', 'Mã chỉ hiển thị một lần. Nếu không còn, tạo mã mới để xoay mã cũ.');
    return;
  }
  if (!receipt) {
    showToast('success', 'Linh kiện đã sẵn sàng tại kho. Khi kỹ thuật viên đến nhận, bấm "Xác nhận đã giao trực tiếp" để tạo QR cho thợ.');
    return;
  }
  await renderReceiptQr(request.id, result.qrToken);
}

async function confirmPhysicalHandover(request: PartRequest) {
  let pickup = warehouseTokens.value[request.id]?.pickup;
  const allocation = allocationFor(request);
  if (actionLoading.value) return;
  if (!canConfirmWarehouseHandover(auth.userRole, auth.user?.id, allocation)) {
    handoverTarget.value = null;
    showToast('error', allocation?.status === 'handed_over'
      ? 'Phiếu này đã bàn giao rồi. Đưa mã nhận hàng cho kỹ thuật viên hoặc cấp lại mã nhận.'
      : 'Trạng thái cấp phát kho chưa sẵn sàng để xác nhận bàn giao trực tiếp.');
    return;
  }
  actionLoading.value = true;
  if (!pickup) {
    // Re-acquire an internal one-time pickup token automatically after page reload or >15m timeout.
    try {
      const prepared = await partRequestsApi.prepareWarehouseQr(request.id, { idempotencyKey: crypto.randomUUID() });
      allocations.value[request.id] = prepared.allocation;
      allocationErrors.value[request.id] = '';
      if (warehouseIssuedTokenSlot(prepared.allocation?.status) === 'receipt') {
        warehouseTokens.value[request.id] = { pickup: null, receipt: prepared.qrToken };
        handoverTarget.value = null;
        actionLoading.value = false;
        showToast('success', 'Kho đã ghi nhận bàn giao trước đó. Đưa mã nhận hàng riêng cho kỹ thuật viên.');
        if (prepared.qrToken) await renderReceiptQr(request.id, prepared.qrToken);
        return;
      }
      pickup = prepared.qrToken;
      warehouseTokens.value[request.id] = { pickup: prepared.qrToken, receipt: null };
    } catch (prepError) {
      handoverTarget.value = null;
      const actual = await partRequestsApi.getWarehouseAllocation(request.id).catch(() => null);
      if (actual) allocations.value[request.id] = actual;
      if (actual?.status === 'handed_over' || actual?.status === 'received') {
        warehouseTokens.value[request.id] = { pickup: null, receipt: null };
        allocationErrors.value[request.id] = '';
        showToast('success', 'Kho đã ghi nhận bàn giao trước đó. Bấm "Cấp lại mã nhận" để lấy mã nhận hàng cho kỹ thuật viên; không bấm giao lại.');
      } else {
        const message = userFacingError(prepError, 'Chưa chuẩn bị được phiên xác thực bàn giao tại kho.');
        allocationErrors.value[request.id] = message;
        showToast('error', `${message} Linh kiện chưa được xuất kho.`);
      }
      actionLoading.value = false;
      return;
    }
    if (!pickup) {
      handoverTarget.value = null;
      actionLoading.value = false;
      showToast('error', 'Không nhận được phiên xác thực bàn giao từ kho. Vui lòng thử lại.');
      return;
    }
  }
  let result: Awaited<ReturnType<typeof partRequestsApi.confirmWarehouseHandover>>;
  try {
    result = await partRequestsApi.confirmWarehouseHandover(request.id, { qrToken: pickup, idempotencyKey: crypto.randomUUID() });
  } catch (error) {
    handoverTarget.value = null;
    const actual = await partRequestsApi.getWarehouseAllocation(request.id).catch(() => null);
    if (actual) allocations.value[request.id] = actual;
    if (actual?.status === 'handed_over' || actual?.status === 'received') {
      warehouseTokens.value[request.id] = { pickup: null, receipt: null };
      allocationErrors.value[request.id] = '';
      showToast('success', 'Kho đã ghi nhận bàn giao trước đó. Bấm "Cấp lại mã nhận" để lấy mã nhận hàng cho kỹ thuật viên; không bấm giao lại.');
    } else {
      if (warehouseTokens.value[request.id]) {
        warehouseTokens.value[request.id] = { pickup: null, receipt: warehouseTokens.value[request.id].receipt };
      }
      const message = userFacingError(error, 'Chưa xác nhận được bàn giao thực tế.');
      allocationErrors.value[request.id] = message;
      showToast('error', `${message} Linh kiện chưa được xuất kho; bấm "Xác nhận đã giao trực tiếp" để thử lại.`);
    }
    actionLoading.value = false;
    return;
  }
  allocations.value[request.id] = result.allocation;
  warehouseTokens.value[request.id] = { pickup: null, receipt: result.qrToken };
  handoverTarget.value = null;
  actionLoading.value = false;
  void refreshRequestRow(request.id);
  if (!result.qrToken) {
    showToast('error', 'Kho đã ghi nhận bàn giao; mã nhận hàng chỉ được hiển thị một lần và hiện không còn trong phiên. Bấm "Cấp lại mã nhận" để lấy mã mới.');
    return;
  }
  showToast('success', 'Đã xác nhận bàn giao thực tế; tồn kho đã được xuất. Đưa mã nhận hàng riêng cho kỹ thuật viên.');
  await renderReceiptQr(request.id, result.qrToken);
}

onMounted(() => {
  void loadData();
  void loadReturnsWaiting();
  void loadWarehouses();
});

async function loadWarehouses() {
  try {
    warehousesList.value = await warehousesApi.list();
  } catch {
    warehousesList.value = [];
  }
}

usePartReturnsRefresh(async () => {
  await Promise.all([loadReturnsWaiting(), loadVisibleCustody(requests.value, loadVersion)]);
});

let queueRefreshTimer: ReturnType<typeof setTimeout> | undefined;
let queueDisposed = false;
const scheduleQueueRefresh = () => {
  if (queueDisposed || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
  clearTimeout(queueRefreshTimer);
  queueRefreshTimer = setTimeout(() => {
    if (!queueDisposed) void loadData({ silent: true });
  }, 150);
};
const stopOrderQueueRefresh = onAnyOrderChange((events) => {
  if (eventsTouch(events, ['part'])) scheduleQueueRefresh();
});
const stopResyncQueueRefresh = onResync(() => scheduleQueueRefresh());
const stopSocketQueueRefresh = chatSocketService.subscribe({
  onNotificationNew: (event) => {
    if (event.type.toUpperCase().startsWith('PART_REQUEST')) scheduleQueueRefresh();
  },
});
const stopOfflineQueueRefresh = whileOffline(() => loadData({ silent: true }), 20000);

const refreshData = async () => { await Promise.all([loadData(), loadReturnsWaiting()]); };
watch(canOperate, () => { custodyByOrder.value = {}; void refreshData(); });
onUnmounted(() => {
  queueDisposed = true;
  clearTimeout(queueRefreshTimer);
  stopOrderQueueRefresh();
  stopResyncQueueRefresh();
  stopSocketQueueRefresh();
  stopOfflineQueueRefresh();
  ++loadVersion; ++custodyReadVersion; ++returnsWaitingVersion;
});

watch([statusFilter, typeFilter, fulfillmentFilter, dateFilter, searchQuery], (_value, _old, onCleanup) => {
  page.value = 1;
  const timer = setTimeout(() => { void loadData(); }, 250);
  onCleanup(() => clearTimeout(timer));
});

const setPage = (next: number) => { page.value = next; void loadData(); };

const replaceRow = (updated: PartRequest) => {
  const idx = requests.value.findIndex((r) => r.id === updated.id);
  if (idx === -1) return;
  const from = requests.value[idx].status.toLowerCase();
  const to = String(updated.status ?? requests.value[idx].status).toLowerCase();
  const counts = serverStatusCounts.value;
  if (counts && from !== to) {
    serverStatusCounts.value = { ...counts, [from]: Math.max(0, (counts[from] ?? 0) - 1), [to]: (counts[to] ?? 0) + 1 };
  }
  requests.value[idx] = updated;
};

const handleMarkReady = async (req: PartRequest) => {
  if (!canOperate.value || actionLoading.value) return;
  actionLoading.value = true;
  try {
    const updated = await partRequestsApi.markReady(req.id);
    replaceRow(updated);
    qrModalRequest.value = updated;
    showToast('success', 'Đã chuẩn bị xong, mã bàn giao đã sẵn sàng.');
  } catch (err: unknown) {
    showToast('error', userFacingError(err, 'Chưa cập nhật được trạng thái, vui lòng thử lại.'));
  } finally {
    actionLoading.value = false;
  }
};

const handleMarkDelivering = async (req: PartRequest) => {
  if (!canOperate.value || actionLoading.value) return;
  actionLoading.value = true;
  try {
    const updated = await partRequestsApi.markDelivering(req.id);
    replaceRow(updated);
    showToast('success', 'Đã chuyển sang đang giao.');
  } catch (err: unknown) {
    showToast('error', userFacingError(err, 'Chưa cập nhật được trạng thái giao hàng, vui lòng thử lại.'));
  } finally {
    actionLoading.value = false;
  }
};

const handleCancelRequest = async () => {
  const req = cancelTarget.value;
  if (!req || !canOperate.value || actionLoading.value) return;
  actionLoading.value = true;
  try {
    const updated = await partRequestsApi.cancel(req.id, 'Quản lý dịch vụ hủy');
    replaceRow(updated);
    showToast('success', 'Đã huỷ yêu cầu linh kiện.');
  } catch (err: unknown) {
    showToast('error', userFacingError(err, 'Chưa huỷ được yêu cầu, vui lòng thử lại.'));
  } finally {
    actionLoading.value = false;
    cancelTarget.value = null;
  }
};

const copyToken = async (token: string) => {
  try {
    await navigator.clipboard.writeText(token);
    copiedToken.value = true;
    copiedInline.value = token;
    setTimeout(() => { copiedToken.value = false; if (copiedInline.value === token) copiedInline.value = null; }, 2000);
  } catch {
    // clipboard fallback
  }
};

const regenerateQr = async () => {
  if (!canOperate.value || actionLoading.value || !qrModalRequest.value) return;
  actionLoading.value = true;
  try {
    const updated = await partRequestsApi.regenerateQr(qrModalRequest.value.id);
    qrModalRequest.value = updated;
    replaceRow(updated);
    showToast('success', 'Đã tạo mã bàn giao mới. Mã cũ không còn hiệu lực.');
  } catch { showToast('error', 'Chưa tạo lại được mã bàn giao. Vui lòng tải lại trang.'); }
  finally { actionLoading.value = false; }
};

const requestCode = (req: PartRequest) => `PR-${req.id.substring(0, 8).toUpperCase()}`;
const isOpen = (req: PartRequest) => ['requested', 'ready', 'delivering'].includes(req.status.toLowerCase());
const isRoutedDelivery = (req: PartRequest) => req.fulfillmentMethod === 'delivery' && !isW3Delivery(req) && allocationFor(req)?.mode === 'warehouse';
const hasQr = (req: PartRequest) => ['ready', 'delivering'].includes(req.status.toLowerCase()) && !!req.qrToken && !isRoutedDelivery(req) && (req.fulfillmentMethod === 'delivery' || allocationFor(req)?.mode === 'legacy');
const canDeliver = (req: PartRequest) => req.status.toLowerCase() === 'ready' && req.fulfillmentMethod === 'delivery' && !isRoutedDelivery(req);
const canMarkLegacyPickupReady = (req: PartRequest) => req.fulfillmentMethod === 'pickup' && allocationFor(req)?.mode === 'legacy';
const typeLabel = (type: string) => (type === 'pre_repair' ? 'Trước sửa chữa' : type === 'quotation' ? 'Báo giá tại chỗ' : type === 'warranty' ? 'Bảo hành' : 'Phát sinh');
const faultyBucketOf = (req: PartRequest) => faultyBucket(req.items);
const needsFaultyAction = (req: PartRequest) => req.requestType === 'warranty' && !!req.items.some((i) => i.faultyStatus) && faultyBucketOf(req) !== 'done';
const faultyReturnLabel = (req: PartRequest) => {
  const bucket = faultyBucketOf(req);
  if (bucket === 'partial') return 'Đã nhận một phần';
  if (bucket === 'to_ship') return 'Đã nhận, chờ gửi hãng';
  if (bucket === 'at_manufacturer') return 'Đã gửi hãng';
  if (bucket === 'done') return req.items.some((i) => i.faultyStatus === 'manufacturer_rejected') ? 'Hãng từ chối, lỗi lắp đặt' : 'Hãng chấp nhận, lỗi nhà sản xuất';
  if (req.faultyReturnedAt) return 'Thợ đã nộp, chờ kho xác nhận nhận';
  if (!req.faultyReturnDueAt) return 'Chờ thợ nhận linh kiện thay thế';
  return `${new Date(req.faultyReturnDueAt).getTime() < Date.now() ? 'Quá hạn nộp' : 'Hạn nộp'} ${vnDateTimeString(req.faultyReturnDueAt)}${req.faultyReturnChargedAt ? ', đã trừ ví phần chưa nhận' : ''}`;
};
const methodLabel = (method: string) => (method === 'delivery' ? 'Giao tận nơi' : 'Lấy tại kho');

const getStatusLabel = (status: PartRequestStatus | string) => {
  switch (status?.toLowerCase()) {
    case 'requested': return 'Chờ chuẩn bị';
    case 'ready': return 'Sẵn sàng giao';
    case 'delivering': return 'Đang giao hàng';
    case 'received': return 'Đã nhận / Đang dùng';
    case 'completed': return 'Hoàn tất';
    case 'cancelled': return 'Đã huỷ';
    default: return 'Trạng thái chưa xác định';
  }
};

const getStatusBadgeClass = (status: PartRequestStatus | string) => {
  switch (status?.toLowerCase()) {
    case 'requested': return 'bg-amber-100/80 text-amber-700 border-amber-200/50';
    case 'ready': return 'bg-sky-100/80 text-sky-700 border-sky-200/50';
    case 'delivering': return 'bg-purple-100/80 text-purple-700 border-purple-200/50';
    case 'received': return 'bg-emerald-100/80 text-emerald-700 border-emerald-200/50';
    case 'completed': return 'bg-blue-100/80 text-blue-700 border-blue-200/50';
    case 'cancelled': return 'bg-rose-100/80 text-rose-700 border-rose-200/50';
    default: return 'bg-slate-100 text-slate-700 border-slate-200';
  }
};

const getUsageStatusLabel = (status: string) => {
  switch (status?.toLowerCase()) {
    case 'pending': return 'Đang giữ (chưa chốt)';
    case 'used': return 'Đã dùng (chỉ tính phí đã duyệt)';
    case 'returned': return 'Ghi nhận không dùng (chưa xác nhận trả kho)';
    default: return 'Chưa rõ';
  }
};

const displayedRequests = computed(() => {
  let list = [...requests.value];
  if (warehouseFilter.value !== 'ALL') {
    list = list.filter((r) => {
      const alloc = allocationFor(r);
      return alloc?.warehouseId === warehouseFilter.value;
    });
  }
  if (sortOrder.value === 'oldest') {
    return list.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }
  return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
});

const paginationPages = computed(() => {
  const total = totalPages.value;
  const current = page.value;
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  if (current <= 4) {
    return [1, 2, 3, 4, 5, '...', total];
  }
  if (current >= total - 3) {
    return [1, '...', total - 4, total - 3, total - 2, total - 1, total];
  }
  return [1, '...', current - 1, current, current + 1, '...', total];
});

function formatTimelineDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${day}/${month} ${hours}:${minutes}`;
}

function formatInfoDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes} ${day}/${month}/${year}`;
}

function timelineState(req: PartRequest, step: 2 | 3 | 4): { completed: boolean; active: boolean; time: string } {
  const status = displayPartRequestStatus(req).toLowerCase();
  if (step === 2) {
    const completed = !['requested', 'cancelled'].includes(status);
    const active = status === 'requested';
    const time = completed ? formatTimelineDate(req.qrGeneratedAt || req.updatedAt) : '';
    return { completed, active, time };
  }
  if (step === 3) {
    const completed = ['received', 'completed'].includes(status);
    const active = ['ready', 'delivering'].includes(status);
    const time = completed
      ? formatTimelineDate(allocationFor(req)?.handedOverAt || req.receivedAt || req.updatedAt)
      : (active ? formatTimelineDate(req.updatedAt) : '');
    return { completed, active, time };
  }
  if (step === 4) {
    const completed = status === 'completed';
    const active = status === 'received';
    const time = completed ? formatTimelineDate(req.completedAt || req.updatedAt) : '';
    return { completed, active, time };
  }
  return { completed: false, active: false, time: '' };
}

function isConfirmedReceived(req: PartRequest) {
  const status = displayPartRequestStatus(req).toLowerCase();
  const allocation = allocationFor(req);
  return status === 'received' || status === 'completed' || allocation?.status === 'received';
}

function getPartCode(item: PartRequestItem) {
  if (item.partCatalogId) {
    const raw = item.partCatalogId.replace(/-/g, '').slice(0, 6).toUpperCase();
    return raw || '000245';
  }
  return '000245';
}

function getIssuedQty(req: PartRequest, item: PartRequestItem) {
  const record = custodyFor(req, item.id);
  if (record && typeof record.issuedQty === 'number') {
    return record.issuedQty;
  }
  const status = displayPartRequestStatus(req).toLowerCase();
  if (status === 'received' || status === 'completed' || status === 'ready' || status === 'delivering') {
    return item.quantity;
  }
  return 0;
}
</script>

<template>
  <div class="space-y-4 sm:space-y-5">
    <!-- Header -->
    <header class="animate-slide-up flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div class="flex items-center gap-3.5 min-w-0">
        <ConsoleTitleArtwork src="/images/ui/console-part-requests.png" />
        <div class="min-w-0">
          <div class="flex items-center gap-2.5 flex-wrap">
            <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">Yêu cầu linh kiện</h1>
            <span
              v-if="!loading && !loadError && totalCount != null"
              class="hidden whitespace-nowrap font-num text-sm font-medium text-slate-400"
              data-testid="page-count"
            >{{ totalCount }}</span>
            <span v-if="!canOperate" class="whitespace-nowrap rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">Chế độ chỉ đọc</span>
          </div>
          <p class="text-xs sm:text-sm text-slate-500 font-normal mt-0.5">Quản lý yêu cầu mượn, cấp linh kiện cho đơn sửa chữa</p>
        </div>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <ConsoleMoreMenu>
          <ConsoleMenuItem :disabled="loading" @click="refreshData">Làm mới</ConsoleMenuItem>
        </ConsoleMoreMenu>
      </div>
    </header>

    <!-- 6 Interactive Summary Status Cards (Tổng + 5 trạng thái) -->
    <section class="animate-slide-up-delay-1 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3.5" aria-label="Số yêu cầu theo trạng thái" title="Nhấn để lọc theo trạng thái">
      <ConsoleStatCard
        v-for="stat in stats"
        :key="stat.key"
        interactive
        compact
        :active="statusFilter === stat.statusValue"
        :loading="loading && serverStatusCounts === null && !requests.length"
        :label="stat.label"
        :value="stat.value"
        :icon="statIcon(stat.key)"
        :tone="statTone(stat.key)"
        @click="setStatusFilter(stat.statusValue === 'ALL' || statusFilter === stat.statusValue ? 'ALL' : stat.statusValue)"
      />
    </section>

    <!-- Search & Dropdown Filter Row -->
    <div class="animate-slide-up-delay-2 relative z-20 rounded-2xl border border-slate-100 bg-white p-2.5 sm:p-3 shadow-[0_1px_3px_rgba(0,0,0,0.05)] flex flex-wrap items-center gap-2.5">
      <!-- Search input -->
      <div class="relative flex-1 min-w-[200px] sm:min-w-[260px]">
        <Search :size="16" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input
          v-model="searchQuery"
          type="search"
          placeholder="Tìm mã yêu cầu, tên linh kiện..."
          class="h-10 w-full rounded-xl border border-slate-200/80 bg-white pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all"
        />
      </div>

      <!-- Date dropdown -->
      <div class="relative flex items-center">
        <Calendar :size="15" class="pointer-events-none absolute left-3 text-slate-500" aria-hidden="true" />
        <select
          v-model="dateFilter"
          class="h-10 rounded-xl border border-slate-200/80 bg-white pl-8 pr-7 text-xs sm:text-sm text-slate-700 appearance-none focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all cursor-pointer"
          aria-label="Thời gian"
        >
          <option value="ALL">Mọi thời gian</option>
          <option value="today">Hôm nay</option>
          <option value="7days">7 ngày qua</option>
          <option value="30days">30 ngày qua</option>
        </select>
        <ChevronDown :size="14" class="pointer-events-none absolute right-2.5 text-slate-400" aria-hidden="true" />
      </div>

      <!-- Type dropdown -->
      <div class="relative flex items-center">
        <Layers :size="15" class="pointer-events-none absolute left-3 text-slate-500" aria-hidden="true" />
        <select
          v-model="typeFilter"
          class="h-10 rounded-xl border border-slate-200/80 bg-white pl-8 pr-7 text-xs sm:text-sm text-slate-700 appearance-none focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all cursor-pointer"
          aria-label="Loại yêu cầu"
        >
          <option value="ALL">Tất cả loại</option>
          <option value="PRE_REPAIR">Trước sửa chữa</option>
          <option value="QUOTATION">Báo giá tại chỗ</option>
          <option value="ADDITIONAL">Phát sinh</option>
          <option value="WARRANTY">Bảo hành</option>
        </select>
        <ChevronDown :size="14" class="pointer-events-none absolute right-2.5 text-slate-400" aria-hidden="true" />
      </div>

      <!-- Status dropdown -->
      <div class="relative flex items-center">
        <SlidersHorizontal :size="15" class="pointer-events-none absolute left-3 text-slate-500" aria-hidden="true" />
        <select
          v-model="statusFilter"
          class="h-10 rounded-xl border border-slate-200/80 bg-white pl-8 pr-7 text-xs sm:text-sm text-slate-700 appearance-none focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all cursor-pointer"
          aria-label="Trạng thái"
        >
          <option value="ALL">Tất cả trạng thái</option>
          <option value="REQUESTED">Chờ chuẩn bị</option>
          <option value="READY">Sẵn sàng giao</option>
          <option value="DELIVERING">Đang giao hàng</option>
          <option value="RECEIVED">Đã nhận</option>
          <option value="COMPLETED">Hoàn tất</option>
          <option value="CANCELLED">Đã huỷ</option>
        </select>
        <ChevronDown :size="14" class="pointer-events-none absolute right-2.5 text-slate-400" aria-hidden="true" />
      </div>

      <!-- Warehouse dropdown -->
      <div class="relative flex items-center">
        <WarehouseIcon :size="15" class="pointer-events-none absolute left-3 text-slate-500" aria-hidden="true" />
        <select
          v-model="warehouseFilter"
          class="h-10 rounded-xl border border-slate-200/80 bg-white pl-8 pr-7 text-xs sm:text-sm text-slate-700 appearance-none focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all cursor-pointer"
          aria-label="Kho"
        >
          <option value="ALL">Tất cả kho</option>
          <option v-for="wh in warehousesList" :key="wh.id" :value="wh.id">{{ wh.name }}</option>
        </select>
        <ChevronDown :size="14" class="pointer-events-none absolute right-2.5 text-slate-400" aria-hidden="true" />
      </div>
    </div>

    <!-- Toast message -->
    <Transition name="fh-fade-slide">
      <div
        v-if="toastMessage"
        class="flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm"
        :class="toastMessage.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'"
        :role="toastMessage.type === 'success' ? 'status' : 'alert'"
      >
        <span>{{ toastMessage.text }}</span>
        <button type="button" class="shrink-0 rounded-lg p-1 transition-colors hover:bg-white/60 cursor-pointer" aria-label="Đóng thông báo" @click="toastMessage = null">
          <X :size="16" aria-hidden="true" />
        </button>
      </div>
    </Transition>

    <!-- Part returns banner -->
    <Transition name="fh-fade-slide">
      <router-link
        v-if="returnsWaiting !== null && returnsWaiting > 0"
        to="/console/part-returns"
        class="flex items-center justify-between gap-3 rounded-2xl border border-amber-200/90 bg-amber-50/80 px-4 py-3 text-sm text-amber-900 transition-colors hover:bg-amber-100/80"
        data-testid="part-returns-link"
      >
        <span><strong class="font-num">{{ returnsWaiting }}</strong> dòng linh kiện đã khai trả đang chờ nhận</span>
        <span class="whitespace-nowrap font-semibold">Mở trang hoàn trả</span>
      </router-link>
    </Transition>

    <Transition name="fh-fade-slide">
      <div v-if="returnsWaitingError" role="alert" class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" data-testid="part-returns-check-error">
        <p>Chưa kiểm tra được linh kiện chờ nhận hoàn trả.</p>
        <div class="flex flex-wrap items-center gap-3">
          <FhButton variant="secondary" size="md" data-testid="part-returns-check-retry" @click="loadReturnsWaiting">Thử lại</FhButton>
          <router-link to="/console/part-returns" class="inline-flex min-h-11 items-center rounded-lg px-2 font-medium underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">Mở trang hoàn trả</router-link>
        </div>
      </div>
    </Transition>

    <!-- Main Content: Left List & Right Detail Pane -->
    <div class="animate-slide-up-delay-3 relative z-10 space-y-5">
      <ConsoleLoadError v-if="loadError" @retry="loadData" />

      <div v-else class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <!-- Left Column: Request List -->
        <section class="lg:col-span-5 flex flex-col rounded-2xl border border-slate-100 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05)] overflow-hidden" aria-label="Danh sách yêu cầu linh kiện">
          <!-- Header of List -->
          <div class="flex items-center justify-between border-b border-slate-100 px-4 py-3 bg-slate-50/50">
            <h3 class="font-bold text-sm text-slate-900">Danh sách yêu cầu ({{ totalCount }})</h3>
            <div class="flex items-center gap-1.5 text-xs text-slate-500">
              <span>Sắp xếp:</span>
              <select v-model="sortOrder" class="bg-transparent font-medium text-slate-700 focus:outline-none cursor-pointer">
                <option value="newest">Mới nhất ⌵</option>
                <option value="oldest">Cũ nhất ⌵</option>
              </select>
            </div>
          </div>

          <!-- Skeleton loading -->
          <div v-if="loading" class="divide-y divide-slate-100/80" aria-busy="true">
            <div v-for="n in 5" :key="`pr-list-skel-${n}`" class="flex items-start gap-3 p-3.5 animate-pulse">
              <div class="mt-0.5 h-9 w-9 shrink-0 rounded-xl bg-ink-200/75" />
              <div class="min-w-0 flex-1 space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <div class="h-4 w-24 rounded bg-ink-200/75" />
                  <div class="h-3 w-20 rounded bg-ink-200/60" />
                </div>
                <div class="h-3.5 w-3/4 rounded bg-ink-200/70" />
                <div class="flex items-center justify-between gap-2">
                  <div class="h-3 w-32 rounded bg-ink-200/60" />
                  <div class="h-5 w-20 rounded-md bg-ink-200/75" />
                </div>
              </div>
            </div>
          </div>

          <!-- Empty list -->
          <p v-else-if="!displayedRequests.length" class="px-4 py-12 text-center text-sm text-slate-500">Không có yêu cầu linh kiện nào phù hợp.</p>

          <!-- List items -->
          <ul v-else class="divide-y divide-slate-100/80" :aria-busy="loading">
            <li v-for="row in displayedRequests" :key="row.id">
              <button
                type="button"
                class="block w-full cursor-pointer p-3.5 text-left transition-all border-l-4"
                :class="selected?.id === row.id ? 'bg-blue-50/70 border-l-blue-600' : 'border-l-transparent hover:bg-slate-50/70'"
                :aria-current="selected?.id === row.id ? 'true' : undefined"
                :data-testid="`part-request-detail-${row.id}`"
                @click="selectRequest(row)"
              >
                <div class="flex items-start gap-3">
                  <!-- Icon square -->
                  <div
                    class="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5"
                    :class="selected?.id === row.id ? 'bg-blue-100/70 text-blue-600' : 'bg-slate-100 border border-slate-200/60 text-slate-500'"
                  >
                    <Package :size="18" aria-hidden="true" />
                  </div>

                  <!-- Body -->
                  <div class="flex-1 min-w-0">
                    <div class="flex items-center justify-between gap-2">
                      <span class="font-bold font-mono text-sm text-slate-900 tracking-tight">{{ requestCode(row) }}</span>
                      <span class="shrink-0 font-mono text-[11px] text-slate-400">{{ vnDateString(row.createdAt) }} {{ vnTimeString(row.createdAt, { hour: '2-digit', minute: '2-digit' }) }}</span>
                    </div>
                    <div class="mt-0.5 text-xs sm:text-sm text-slate-600 truncate font-medium">
                      {{ itemsSummary(row) }}
                    </div>
                    <div class="mt-1 flex items-center justify-between gap-2">
                      <span class="text-xs text-slate-400 truncate">
                        {{ typeLabel(row.requestType) }} · {{ methodLabel(row.fulfillmentMethod) }}<template v-if="warehouseLabel(row)"> · {{ warehouseLabel(row) }}</template>
                      </span>
                      <span class="inline-flex shrink-0 items-center whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium" :class="getStatusBadgeClass(displayPartRequestStatus(row))">
                        {{ getStatusLabel(displayPartRequestStatus(row)) }}
                      </span>
                    </div>

                    <!-- Manager custody mirror for test verification -->
                    <div :data-testid="`manager-part-item-${row.id}`" class="hidden">
                      <template v-for="it in row.items || []" :key="it.id">
                        <template v-for="rec in [custodyFor(row, it.id)]" :key="rec?.partRequestItemId ?? it.id">
                          <div v-if="rec">
                            <span>Cấp {{ rec.issuedQty }} · Dùng {{ rec.usedQty }}</span>
                            <span>Khai trả {{ rec.declaredQty }} · Đã nhận trả {{ rec.managerAcceptedQty }}</span>
                            <span v-if="partCustodyQuantities(rec).awaitingManager > 0">Chờ nhận {{ partCustodyQuantities(rec).awaitingManager }}</span>
                            <span v-else-if="rec.managerAcceptedQty > 0">Đã nhận trả {{ rec.managerAcceptedQty }}</span>
                            <span v-else-if="rec.outstandingQty > 0">Cần trả kho {{ rec.outstandingQty }}</span>
                          </div>
                          <div v-else>
                            <span>{{ custodyReadLabel(row) }}</span>
                          </div>
                        </template>
                      </template>
                    </div>
                  </div>
                </div>
              </button>
            </li>
          </ul>

          <!-- Pagination inside left card -->
          <nav v-if="totalPages > 1 || totalCount > 0" class="border-t border-slate-100 px-4 py-3 flex items-center justify-between text-xs text-slate-500 bg-slate-50/30" aria-label="Phân trang" data-testid="pagination">
            <span class="font-num" data-testid="pagination-summary">Trang {{ page }}/{{ totalPages }}</span>
            <div class="flex items-center gap-1 font-num">
              <button
                type="button"
                class="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                :disabled="loading || page <= 1"
                aria-label="Trang trước"
                data-testid="pagination-prev"
                @click="setPage(page - 1)"
              >
                <ChevronLeft :size="15" />
              </button>

              <template v-for="(p, idx) in paginationPages" :key="idx">
                <span v-if="p === '...'" class="w-5 text-center text-slate-400">…</span>
                <button
                  v-else
                  type="button"
                  class="w-7 h-7 rounded-lg flex items-center justify-center text-xs transition-colors font-medium"
                  :class="page === p ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-700 hover:bg-slate-100'"
                  :disabled="loading || page === p"
                  :data-testid="`pagination-page-${p}`"
                  @click="setPage(Number(p))"
                >
                  {{ p }}
                </button>
              </template>

              <button
                type="button"
                class="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                :disabled="loading || page >= totalPages"
                aria-label="Trang sau"
                data-testid="pagination-next"
                @click="setPage(page + 1)"
              >
                <ChevronRight :size="15" />
              </button>
            </div>
          </nav>
        </section>

        <!-- Right Column: Request Detail -->
        <section
          v-if="selected"
          ref="detailPane"
          class="lg:col-span-7 rounded-2xl border border-slate-100 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.05)] space-y-5 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto overscroll-contain"
          aria-labelledby="pr-detail-title"
          :data-testid="`part-request-pane-${selected.id}`"
        >
          <!-- 1. Header chi tiết -->
          <header class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div class="flex items-start gap-3.5 min-w-0">
              <div class="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0">
                <Package :size="24" aria-hidden="true" />
              </div>
              <div class="min-w-0 space-y-0.5">
                <div class="flex items-center gap-2 flex-wrap">
                  <h2 id="pr-detail-title" class="font-bold font-mono text-lg text-slate-900 tracking-tight">{{ requestCode(selected) }}</h2>
                  <span class="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                    {{ getStatusLabel(displayPartRequestStatus(selected)) }}
                  </span>
                </div>
                <p class="text-xs sm:text-sm text-slate-500 font-normal">
                  {{ typeLabel(selected.requestType) }} · {{ methodLabel(selected.fulfillmentMethod) }}
                </p>
                <div>
                  <router-link :to="`/console/orders/${selected.serviceOrderId}`" class="text-xs sm:text-sm font-medium text-blue-600 hover:text-blue-700 hover:underline inline-flex items-center gap-1 mt-0.5">
                    Xem đơn sửa chữa
                    <ExternalLink :size="13" aria-hidden="true" />
                  </router-link>
                </div>
              </div>
            </div>

            <!-- Action buttons for operators -->
            <div class="flex flex-wrap items-center justify-end gap-2">
              <FhButton
                v-if="canConfirmWarehouseHandover(auth.userRole, auth.user?.id, allocationFor(selected))"
                variant="primary" size="sm" :disabled="actionLoading" @click="handoverTarget = selected"
              >Xác nhận đã giao trực tiếp</FhButton>
              <FhButton
                v-else-if="canPreparePickupQr(selected)"
                variant="primary" size="sm" :disabled="actionLoading" @click="prepareWarehouseQr(selected)"
              >{{ allocationFor(selected)?.status === 'handed_over' ? 'Cấp lại mã nhận' : 'Sẵn sàng giao tại kho' }}</FhButton>
              <FhButton
                v-else-if="!canPreparePickupQr(selected) && canOperate && selected.status.toLowerCase() === 'requested' && !isW3Delivery(selected) && !isRoutedDelivery(selected) && (selected.fulfillmentMethod === 'delivery' || canMarkLegacyPickupReady(selected))"
                variant="primary" size="sm" :disabled="actionLoading" @click="handleMarkReady(selected)"
              >Chuẩn bị xong</FhButton>
              <FhButton
                v-else-if="!canPreparePickupQr(selected) && canOperate && canDeliver(selected)"
                variant="primary" size="sm" :disabled="actionLoading" @click="handleMarkDelivering(selected)"
              >Giao hàng</FhButton>
              <FhButton v-if="hasQr(selected)" variant="secondary" size="sm" @click="qrModalRequest = selected">Mã QR</FhButton>
              <ConsoleMoreMenu v-if="canOperate && isOpen(selected)" label="Thao tác khác với yêu cầu">
                <ConsoleMenuItem danger :disabled="actionLoading" @click="cancelTarget = selected">Huỷ yêu cầu</ConsoleMenuItem>
              </ConsoleMoreMenu>
            </div>
          </header>

          <!-- 2. Tiến trình xử lý (Horizontal Stepper) -->
          <div class="py-3 px-2 border-b border-slate-100">
            <!-- Cancelled timeline -->
            <div v-if="displayPartRequestStatus(selected).toLowerCase() === 'cancelled'" class="flex items-center justify-center gap-8 py-2">
              <div class="flex flex-col items-center">
                <div class="w-8 h-8 rounded-full bg-blue-600 text-white flex items-center justify-center shadow-xs">
                  <Check :size="15" aria-hidden="true" />
                </div>
                <span class="mt-1 text-xs font-semibold text-slate-800">Tạo yêu cầu</span>
                <span class="text-[11px] text-slate-400 font-mono">{{ formatTimelineDate(selected.createdAt) }}</span>
              </div>
              <div class="h-0.5 w-20 bg-rose-200"></div>
              <div class="flex flex-col items-center">
                <div class="w-8 h-8 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-xs">
                  <X :size="15" aria-hidden="true" />
                </div>
                <span class="mt-1 text-xs font-semibold text-rose-700">Đã hủy</span>
                <span class="text-[11px] text-rose-400 font-mono">{{ formatTimelineDate(selected.cancelledAt || selected.updatedAt) }}</span>
              </div>
            </div>

            <!-- 4-step normal flow -->
            <div v-else class="relative">
              <div class="flex items-start justify-between relative z-10">
                <!-- Step 1: Tạo yêu cầu -->
                <div class="flex flex-col items-center flex-1 text-center">
                  <div class="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-blue-600 text-white flex items-center justify-center shadow-xs">
                    <Check :size="15" aria-hidden="true" />
                  </div>
                  <span class="mt-1.5 text-xs font-semibold text-slate-800">Tạo yêu cầu</span>
                  <span class="text-[11px] text-slate-500 font-mono">{{ formatTimelineDate(selected.createdAt) }}</span>
                </div>

                <!-- Step 2: Chuẩn bị -->
                <div class="flex flex-col items-center flex-1 text-center">
                  <div
                    class="w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shadow-xs transition-colors"
                    :class="timelineState(selected, 2).completed ? 'bg-blue-600 text-white' : timelineState(selected, 2).active ? 'bg-blue-500 text-white ring-4 ring-blue-100' : 'bg-slate-100 text-slate-400 border border-slate-200'"
                  >
                    <Check v-if="timelineState(selected, 2).completed" :size="15" aria-hidden="true" />
                    <span v-else class="w-2 h-2 rounded-full" :class="timelineState(selected, 2).active ? 'bg-white' : 'bg-slate-300'"></span>
                  </div>
                  <span class="mt-1.5 text-xs font-semibold" :class="timelineState(selected, 2).completed || timelineState(selected, 2).active ? 'text-slate-800' : 'text-slate-400'">Chuẩn bị</span>
                  <span v-if="timelineState(selected, 2).time" class="text-[11px] text-slate-500 font-mono">{{ timelineState(selected, 2).time }}</span>
                </div>

                <!-- Step 3: Đã bàn giao / Đang giao -->
                <div class="flex flex-col items-center flex-1 text-center">
                  <div
                    class="w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shadow-xs transition-colors"
                    :class="timelineState(selected, 3).completed ? 'bg-blue-600 text-white' : timelineState(selected, 3).active ? 'bg-blue-500 text-white ring-4 ring-blue-100' : 'bg-slate-100 text-slate-400 border border-slate-200'"
                  >
                    <Check v-if="timelineState(selected, 3).completed" :size="15" aria-hidden="true" />
                    <span v-else class="w-2 h-2 rounded-full" :class="timelineState(selected, 3).active ? 'bg-white' : 'bg-slate-300'"></span>
                  </div>
                  <span class="mt-1.5 text-xs font-semibold" :class="timelineState(selected, 3).completed || timelineState(selected, 3).active ? 'text-slate-800' : 'text-slate-400'">
                    {{ selected.fulfillmentMethod === 'delivery' ? 'Đang giao' : 'Đã bàn giao' }}
                  </span>
                  <span v-if="timelineState(selected, 3).time" class="text-[11px] text-slate-500 font-mono">{{ timelineState(selected, 3).time }}</span>
                </div>

                <!-- Step 4: Hoàn tất -->
                <div class="flex flex-col items-center flex-1 text-center">
                  <div
                    class="w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shadow-xs transition-colors"
                    :class="timelineState(selected, 4).completed ? 'bg-emerald-500 text-white ring-2 ring-emerald-200' : timelineState(selected, 4).active ? 'bg-blue-500 text-white ring-4 ring-blue-100' : 'bg-slate-100 text-slate-400 border border-slate-200'"
                  >
                    <Check v-if="timelineState(selected, 4).completed" :size="15" aria-hidden="true" />
                    <span v-else class="w-2 h-2 rounded-full" :class="timelineState(selected, 4).active ? 'bg-white' : 'bg-slate-300'"></span>
                  </div>
                  <span class="mt-1.5 text-xs font-semibold" :class="timelineState(selected, 4).completed ? 'text-emerald-700' : timelineState(selected, 4).active ? 'text-slate-800' : 'text-slate-400'">Hoàn tất</span>
                  <span v-if="timelineState(selected, 4).time" class="text-[11px] text-slate-500 font-mono">{{ timelineState(selected, 4).time }}</span>
                </div>
              </div>

              <!-- Connecting Line -->
              <div class="absolute top-3.5 sm:top-4 left-[12.5%] right-[12.5%] -translate-y-1/2 flex items-center z-0 pointer-events-none">
                <div class="h-0.5 flex-1 transition-colors" :class="timelineState(selected, 2).completed ? 'bg-blue-600' : 'bg-slate-200'"></div>
                <div class="h-0.5 flex-1 transition-colors" :class="timelineState(selected, 3).completed ? 'bg-blue-600' : 'bg-slate-200'"></div>
                <div class="h-0.5 flex-1 transition-colors" :class="timelineState(selected, 4).completed ? 'bg-emerald-500' : 'bg-slate-200'"></div>
              </div>
            </div>
          </div>

          <!-- 3. Hai thẻ thông tin (2 Cards) -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <!-- Left Card: Thông tin yêu cầu -->
            <div class="rounded-xl border border-slate-100 bg-slate-50/50 p-4 space-y-2.5">
              <div class="flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
                <Info :size="15" class="text-blue-600 shrink-0" aria-hidden="true" />
                <span>Thông tin yêu cầu</span>
              </div>

              <div class="space-y-2 text-xs sm:text-sm">
                <div v-if="selected.serviceOrderCode" class="flex justify-between items-baseline gap-2">
                  <span class="text-slate-500 shrink-0">Mã đơn sửa chữa</span>
                  <span class="font-mono font-semibold text-slate-900 text-right">{{ selected.serviceOrderCode }}</span>
                </div>

                <div v-if="selected.technicianName || selected.technicianPhone" class="flex justify-between items-baseline gap-2">
                  <span class="text-slate-500 shrink-0">Kỹ thuật viên</span>
                  <span class="text-right text-slate-900">
                    <span class="font-medium">{{ selected.technicianName || 'Kỹ thuật viên' }}</span>
                    <template v-if="selected.technicianPhone">
                      ·
                      <a :href="`tel:${selected.technicianPhone}`" class="font-mono font-medium text-blue-600 hover:underline">{{ selected.technicianPhone }}</a>
                    </template>
                  </span>
                </div>

                <div class="flex justify-between items-baseline gap-2">
                  <span class="text-slate-500 shrink-0">Kho xuất</span>
                  <span class="font-medium text-slate-900 text-right truncate">
                    {{ allocationFor(selected)?.warehouseName || warehouseLabel(selected) || (isConfirmedReceived(selected) && selected.fulfillmentMethod === 'delivery' ? 'Đã xuất kho qua ĐVVC' : selected.fulfillmentMethod === 'delivery' ? 'Chọn ở mục giao hàng bên dưới' : 'Chưa phân bổ kho') }}
                  </span>
                </div>

                <div class="flex justify-between items-baseline gap-2">
                  <span class="text-slate-500 shrink-0">Tạo lúc</span>
                  <span class="font-mono text-slate-800 text-right">{{ formatInfoDate(selected.createdAt) }}</span>
                </div>

                <div class="flex justify-between items-baseline gap-2">
                  <span class="text-slate-500 shrink-0">Đã nhận</span>
                  <span class="font-mono text-slate-800 text-right">
                    {{ selected.receivedAt ? formatInfoDate(selected.receivedAt) : (isConfirmedReceived(selected) ? (formatInfoDate(selected.updatedAt) || 'Đã xác nhận nhận') : 'Chưa nhận') }}
                  </span>
                </div>

                <div v-if="selected.requestType === 'warranty'" class="flex justify-between items-baseline gap-2 pt-1 border-t border-slate-100">
                  <span class="text-slate-500 shrink-0">Linh kiện hỏng</span>
                  <span class="text-right text-slate-800">
                    {{ faultyReturnLabel(selected) }}
                    <router-link v-if="canOperate && needsFaultyAction(selected)" to="/console/part-returns" class="ml-1 font-medium text-blue-600 hover:underline">Xử lý</router-link>
                  </span>
                </div>
              </div>
            </div>

            <!-- Right Card: Lấy hàng tại kho / Giao tận nơi -->
            <div class="rounded-xl border border-slate-100 bg-slate-50/50 p-4 space-y-2.5" :data-testid="`warehouse-allocation-${selected.id}`">
              <div class="flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
                <MapPin :size="15" class="text-blue-600 shrink-0" aria-hidden="true" />
                <span>{{ selected.fulfillmentMethod === 'delivery' ? 'Giao hàng tận nơi' : 'Lấy hàng tại kho' }}</span>
              </div>

              <div class="space-y-2 text-xs sm:text-sm">
                <!-- Status confirmation note -->
                <div class="flex items-start gap-1.5">
                  <CheckCircle2 v-if="isConfirmedReceived(selected)" :size="15" class="text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span v-if="isConfirmedReceived(selected)" class="text-emerald-700 font-medium">
                    Kỹ thuật viên đã xác nhận nhận hàng.
                  </span>
                  <span v-else-if="allocationFor(selected)?.status === 'handed_over'" class="text-blue-700 font-medium">
                    Quản lý đã bàn giao thực tế; tồn đã xuất.
                  </span>
                  <span v-else-if="allocationFor(selected)?.status === 'ready'" class="text-blue-700 font-medium">
                    Linh kiện đã sẵn sàng tại kho; đang chờ bàn giao trực tiếp cho kỹ thuật viên.
                  </span>
                  <span v-else-if="allocationFor(selected)?.status === 'reserved'" class="text-blue-700 font-medium">
                    Đã giữ toàn bộ linh kiện tại một kho.
                  </span>
                  <span v-else-if="allocationFor(selected)?.status === 'stock_unavailable'" class="text-amber-700 font-medium">
                    Không có kho FixHome nào đủ toàn bộ linh kiện yêu cầu.
                  </span>
                  <span v-else class="text-slate-600 font-medium">
                    {{ selected.fulfillmentMethod === 'delivery' ? 'Đang chuẩn bị giao' : 'Chờ xác nhận lấy hàng' }}
                  </span>
                </div>

                <!-- Address -->
                <div class="flex items-start gap-1.5 text-slate-600">
                  <MapPin :size="14" class="text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span class="line-clamp-2">
                    Địa chỉ: {{ allocationFor(selected)?.warehouseAddress || (isConfirmedReceived(selected) && selected.fulfillmentMethod === 'delivery' ? 'Đã hoàn tất giao qua đơn vị vận chuyển' : selected.fulfillmentMethod === 'delivery' ? 'Xem thông tin kho xử lý giao hàng bên dưới' : 'Chưa có địa chỉ kho phân bổ') }}
                  </span>
                </div>

                <!-- Distance -->
                <p
                  v-if="warehouseDistanceSummary(allocationFor(selected))"
                  class="text-xs text-slate-500"
                >
                  <Route :size="14" class="text-slate-400 shrink-0 inline mr-1" aria-hidden="true" />
                  {{ warehouseDistanceSummary(allocationFor(selected)) }}
                </p>
                <p v-else-if="allocationFor(selected)?.reviewRequired" class="text-xs text-slate-500">
                  <Route :size="14" class="text-slate-400 shrink-0 inline mr-1" aria-hidden="true" />
                  Chưa xác minh khoảng cách; quản lý cần kiểm tra. Không có km hoặc thời gian ước tính.
                </p>

                <!-- Warehouse handover state (Pickup token stays strictly internal; only Receipt QR is issued for the technician) -->
                <div
                  v-if="allocationFor(selected)?.status === 'ready' && canOperate && allocationFor(selected)?.responsibleUserId === auth.user?.id"
                  class="rounded-xl border border-sky-200 bg-sky-50/70 p-3 mt-2 text-xs text-sky-900 space-y-1"
                  data-testid="warehouse-ready-notice"
                >
                  <p class="font-semibold">Linh kiện đã sẵn sàng tại kho</p>
                  <p>Khi kỹ thuật viên đến nhận, bấm <strong>Xác nhận đã giao trực tiếp</strong> để xuất kho và tạo mã QR nhận hàng riêng (hiệu lực 48 giờ) cho kỹ thuật viên quét.</p>
                </div>

                <div v-if="warehouseTokens[selected.id]?.receipt && canOperate && allocationFor(selected)?.responsibleUserId === auth.user?.id" class="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 mt-2">
                  <img v-if="warehouseQrImages[selected.id]?.receipt" :src="warehouseQrImages[selected.id]?.receipt" alt="QR xác nhận nhận hàng riêng cho kỹ thuật viên" class="h-32 w-32 rounded-lg border border-slate-200 bg-white p-1" />
                  <div class="min-w-0 flex-1 space-y-1.5">
                    <p class="text-xs font-semibold text-emerald-800">Đưa mã nhận hàng riêng này cho kỹ thuật viên (hiệu lực 48 giờ).</p>
                    <p class="break-all font-mono text-xs text-slate-700 select-all">{{ warehouseTokens[selected.id]?.receipt }}</p>
                    <FhButton variant="secondary" size="sm" data-testid="copy-receipt-code" @click="copyToken(warehouseTokens[selected.id]?.receipt ?? '')">
                      {{ copiedInline === warehouseTokens[selected.id]?.receipt ? 'Đã chép mã' : 'Sao chép mã' }}
                    </FhButton>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Delivery operations panels if applicable -->
          <div v-if="selected.fulfillmentMethod === 'delivery'" class="space-y-3">
            <ShippingShareBreakdown :snapshot="selected" role="manager" :fulfillment-method="selected.fulfillmentMethod" />
            <template v-if="isW3Delivery(selected)">
              <div
                v-if="!canOperate"
                class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700"
                data-testid="delivery-manager-role-hint"
              >
                Chỉ tài khoản Quản lý dịch vụ được gán phụ trách kho mới có quyền thao tác đề xuất và bàn giao cho đơn vị giao hàng.
              </div>
              <div
                v-else-if="selected.requestType !== 'additional'"
                class="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-800"
                data-testid="delivery-request-type-hint"
              >
                Luồng điều phối giao tận nơi trực tuyến hiện chỉ áp dụng cho yêu cầu Phát sinh (đã được khách duyệt). Với phiếu Trước sửa chữa hoặc Bảo hành, kho phối hợp bàn giao trực tiếp.
              </div>
              <div
                v-else-if="!isDeliveryPhysicalRequestId(selected.id)"
                class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700"
                data-testid="delivery-legacy-id-hint"
              >
                Mã yêu cầu này chưa thuộc phạm vi điều phối giao nhận trực tuyến W3.
              </div>
              <div
                v-if="selected.requestType === 'additional' && selected.shippingFee >= 0 && isDeliveryPhysicalRequestId(selected.id)"
                class="rounded-[var(--radius-md)] border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden"
              >
                <DeliveryOperationsPanel
                  :key="`ops-${selected.id}`"
                  :request-id="selected.id"
                  :fulfillment-method="selected.fulfillmentMethod"
                  :request-type="selected.requestType"
                  :shipping-fee="selected.shippingFee"
                  audience="manager"
                  embedded
                  @quote-state="deliveryHasQuote[selected.id] = $event"
                />
                <DeliveryTermsPanel
                  v-if="selected.shippingFee > 0 && deliveryHasQuote[selected.id]"
                  :key="`terms-${selected.id}`"
                  :request-id="selected.id"
                  :request-type="selected.requestType"
                  :fulfillment-method="selected.fulfillmentMethod"
                  :shipping-fee="selected.shippingFee"
                  audience="manager"
                  :technician-id="selected.technicianId"
                  embedded
                  :delivery-completed="isConfirmedReceived(selected)"
                />
              </div>
            </template>

            <!-- Simplified Delivery Workflow: Optimal Warehouse -> Adjust Fee (optional) -> Pack & 1 QR -> Photo-verified Dispatch -> Tech Scans QR -->
            <div
              v-else-if="selected.requestType !== 'warranty'"
              class="rounded-2xl border border-slate-200 bg-white p-4 space-y-4"
              data-testid="delivery-simplified-panel"
            >
              <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div>
                  <h3 class="text-sm font-semibold text-slate-900">Điều phối giao hàng bằng QR &amp; Ảnh xác thực</h3>
                  <p class="text-xs text-slate-500">
                    {{ allocationFor(selected)?.warehouseName ? `Kho điều phối tối ưu: ${allocationFor(selected)?.warehouseName}` : 'Chờ xử lý giao hàng' }}
                  </p>
                </div>
                <span
                  v-if="selected.deliveryFeeStatus === 'pending_consent'"
                  class="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800"
                >Chờ Khách &amp; Thợ đồng ý phí ship</span>
                <span
                  v-else-if="selected.deliveryFeeStatus === 'agreed'"
                  class="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700"
                >Đã thống nhất phí ship</span>
                <span
                  v-else-if="selected.deliveryFeeStatus === 'rejected'"
                  class="rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-medium text-rose-700"
                >Cần điều chỉnh lại phí ship</span>
              </div>

              <div v-if="!canOperate" class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                Chế độ chỉ đọc. Chỉ Quản lý dịch vụ được phân công phụ trách kho mới có thể điều chỉnh phí, đóng gói tạo QR và xác nhận giao hàng.
              </div>
              <div v-else-if="!canOperateDelivery(selected)" class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Đơn giao linh kiện này được điều về kho do Quản lý dịch vụ khác phụ trách.
              </div>
              <div v-else-if="allocationFor(selected)?.status === 'stock_unavailable'" class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Hiện không có kho FixHome nào đủ toàn bộ linh kiện để xuất giao.
              </div>
              <template v-else>
                <!-- Step 1: Fee Review / Adjustment while status === 'requested' -->
                <div v-if="selected.status.toLowerCase() === 'requested'" class="space-y-3">
                  <div class="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5 space-y-2.5">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="text-xs font-semibold text-slate-800">Bước 1 · Điều chỉnh phí ship (nếu cần)</span>
                      <span class="text-xs text-slate-500">Hiện tại: <strong class="font-mono text-slate-900">{{ Number(selected.shippingFee || 0).toLocaleString('vi-VN') }} ₫</strong></span>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label class="text-xs text-slate-600 block">
                        Phí giao đề xuất (VND)
                        <input
                          v-model="deliveryFeeDraft[selected.id]"
                          type="number"
                          min="0"
                          step="1000"
                          data-testid="delivery-adjust-fee-input"
                          class="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </label>
                      <label class="text-xs text-slate-600 block">
                        Ghi chú cho Khách &amp; Thợ (tùy chọn)
                        <input
                          v-model="deliveryNoteDraft[selected.id]"
                          type="text"
                          maxlength="500"
                          placeholder="VD: Điều chỉnh theo cước GrabExpress"
                          data-testid="delivery-adjust-note-input"
                          class="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </label>
                    </div>
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <p v-if="selected.deliveryFeeStatus === 'pending_consent'" class="text-xs text-amber-700">
                        Đã gửi mức {{ Number(selected.deliveryProposedShippingFee ?? 0).toLocaleString('vi-VN') }} ₫ · Khách: {{ selected.deliveryCustomerConsentedAt ? 'Đã đồng ý' : 'Chờ' }} · Thợ: {{ selected.deliveryTechnicianConsentedAt ? 'Đã đồng ý' : 'Chờ' }}
                      </p>
                      <p v-else class="text-[11px] text-slate-500">Nếu giữ nguyên phí hiện tại, bỏ qua bước gửi lại và bấm Chuẩn bị hàng bên dưới.</p>
                      <FhButton variant="secondary" size="sm" :disabled="actionLoading" data-testid="delivery-send-fee-btn" @click="submitDeliveryFeeAdjustment(selected)">
                        Gửi Khách &amp; Thợ đồng ý
                      </FhButton>
                    </div>
                  </div>

                  <!-- Step 2 Trigger: Pack & Generate 1 Parcel QR -->
                  <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-100 bg-blue-50/50 p-3.5">
                    <div class="space-y-0.5">
                      <p class="text-xs font-semibold text-slate-900">Bước 2 · Chuẩn bị hàng &amp; Xuất QR dán đơn</p>
                      <p class="text-xs text-slate-600">Khi đóng gói xong, tạo 1 mã QR để dán lên gói linh kiện giao đi.</p>
                    </div>
                    <FhButton
                      variant="primary"
                      size="sm"
                      :disabled="actionLoading || selected.deliveryFeeStatus === 'pending_consent' || selected.deliveryFeeStatus === 'rejected'"
                      data-testid="delivery-prepare-qr-btn"
                      @click="handlePrepareDelivery(selected)"
                    >
                      Chuẩn bị hàng &amp; tạo QR
                    </FhButton>
                  </div>
                </div>

                <!-- Step 2 Active + Step 3 (Photo required before DELIVERING) when status === 'ready' -->
                <div v-else-if="selected.status.toLowerCase() === 'ready'" class="space-y-3">
                  <div v-if="selected.qrToken" class="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5" data-testid="delivery-parcel-qr-box">
                    <img
                      v-if="deliveryQrImages[selected.id]"
                      :src="deliveryQrImages[selected.id]"
                      alt="Mã QR dán lên đơn giao linh kiện"
                      class="h-28 w-28 rounded-lg border border-slate-200 bg-white p-1"
                    />
                    <div class="min-w-0 flex-1 space-y-1.5">
                      <p class="text-xs font-semibold text-emerald-800">Mã QR dán lên gói hàng (Thợ sẽ quét mã này khi nhận)</p>
                      <p class="break-all font-mono text-xs text-slate-800 select-all" data-testid="delivery-qr-token-text">{{ selected.qrToken }}</p>
                      <div class="flex flex-wrap gap-2">
                        <FhButton variant="secondary" size="sm" @click="copyToken(selected.qrToken)">
                          {{ copiedInline === selected.qrToken ? 'Đã chép mã' : 'Sao chép mã' }}
                        </FhButton>
                        <FhButton variant="secondary" size="sm" :disabled="actionLoading" @click="handleRotateDeliveryQr(selected)">
                          Tạo lại QR
                        </FhButton>
                      </div>
                    </div>
                  </div>

                  <div class="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-2.5" data-testid="delivery-dispatch-photo-box">
                    <p class="text-xs font-semibold text-slate-900">Bước 3 · Chụp/tải ảnh xác thực để chuyển Đang giao</p>
                    <p class="text-xs text-slate-600">Bắt buộc có ảnh chụp gói hàng đã dán QR hoặc bàn giao cho đơn vị vận chuyển mới chuyển được sang trạng thái Đang giao.</p>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label class="text-xs text-slate-700 block">
                        Ảnh xác thực giao hàng (bắt buộc)
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          data-testid="delivery-dispatch-file-input"
                          class="mt-1 block w-full rounded-lg border border-dashed border-slate-300 bg-white p-1.5 text-xs text-slate-600 cursor-pointer"
                          @change="onDeliveryFileSelected(selected.id, $event)"
                        />
                        <span v-if="deliveryDispatchFiles[selected.id]" class="mt-1 block text-[11px] font-medium text-emerald-700">
                          Đã chọn: {{ deliveryDispatchFiles[selected.id]?.name }}
                        </span>
                      </label>
                      <label class="text-xs text-slate-700 block">
                        Mã vận đơn / Shipper (tùy chọn)
                        <input
                          v-model="deliveryCourierDraft[selected.id]"
                          type="text"
                          maxlength="256"
                          placeholder="VD: GRAB-001 hoặc SĐT shipper"
                          data-testid="delivery-courier-ref-input"
                          class="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </label>
                    </div>
                    <div class="flex justify-end">
                      <FhButton
                        variant="primary"
                        size="sm"
                        :disabled="actionLoading || !deliveryDispatchFiles[selected.id]"
                        data-testid="delivery-dispatch-submit-btn"
                        @click="handleDispatchDelivery(selected)"
                      >
                        <Camera :size="14" aria-hidden="true" />
                        Xác nhận đang giao hàng
                      </FhButton>
                    </div>
                  </div>
                </div>

                <!-- Step 4: Delivering / Received status + signed dispatch photo viewer -->
                <div v-else-if="['delivering', 'received', 'completed'].includes(selected.status.toLowerCase())" class="space-y-2.5">
                  <div class="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs space-y-1.5">
                    <p class="font-medium text-slate-800">
                      {{ selected.status.toLowerCase() === 'delivering'
                        ? 'Đơn đang được giao tới kỹ thuật viên. Chờ kỹ thuật viên quét mã QR dán trên gói hàng để hoàn tất.'
                        : 'Kỹ thuật viên đã quét mã QR và xác nhận nhận linh kiện.' }}
                    </p>
                    <p v-if="selected.deliveryCourierReference" class="text-slate-600">
                      Mã vận đơn / Shipper: <span class="font-mono font-medium text-slate-900">{{ selected.deliveryCourierReference }}</span>
                    </p>
                    <div v-if="selected.hasDeliveryDispatchPhoto" class="pt-1 space-y-2">
                      <FhButton variant="secondary" size="sm" @click="loadDeliveryDispatchPhoto(selected)">
                        <Camera :size="14" aria-hidden="true" />
                        {{ deliveryPhotoUrls[selected.id] ? 'Tải lại ảnh xác thực' : 'Xem ảnh xác thực giao hàng' }}
                      </FhButton>
                      <img
                        v-if="deliveryPhotoUrls[selected.id]"
                        :src="deliveryPhotoUrls[selected.id]"
                        alt="Ảnh xác thực bàn giao giao hàng"
                        class="max-h-52 rounded-lg border border-slate-200 object-cover"
                      />
                    </div>
                  </div>
                </div>
              </template>
            </div>
          </div>

          <!-- 4. Danh sách linh kiện (Table) -->
          <div class="space-y-3">
            <div class="flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-900">
              <Boxes :size="16" class="text-blue-600 shrink-0" aria-hidden="true" />
              <span>Danh sách linh kiện ({{ (selected.items || []).length }})</span>
            </div>

            <div class="overflow-x-auto rounded-xl border border-slate-100 bg-white shadow-xs">
              <table class="w-full text-left text-xs sm:text-sm">
                <thead class="bg-slate-50/80 text-slate-500 border-b border-slate-100 font-medium">
                  <tr>
                    <th class="py-2.5 px-3 text-center w-10">#</th>
                    <th class="py-2.5 px-3">Linh kiện</th>
                    <th class="py-2.5 px-3 text-center whitespace-nowrap">Số lượng yêu cầu</th>
                    <th class="py-2.5 px-3 text-center whitespace-nowrap">Số lượng cấp</th>
                    <th class="py-2.5 px-3">Ghi chú</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  <tr v-for="(item, idx) in selected.items || []" :key="item.id" :data-testid="`manager-part-detail-${item.id}`">
                    <td class="py-3 px-3 text-center text-slate-400 font-mono">{{ idx + 1 }}</td>
                    <td class="py-3 px-3" :data-testid="`manager-part-${item.id}`">
                      <div class="flex items-center gap-2.5">
                        <div class="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200/70 overflow-hidden flex items-center justify-center shrink-0">
                          <Package :size="16" class="text-slate-400" />
                        </div>
                        <div class="min-w-0">
                          <p class="font-medium text-slate-900 leading-tight">{{ item.partNameSnapshot }}</p>
                          <p class="text-[11px] text-slate-400 font-mono mt-0.5">(LK-{{ getPartCode(item) }})</p>
                        </div>
                      </div>
                    </td>
                    <td class="py-3 px-3 text-center font-bold text-slate-800 font-mono">{{ item.quantity }}</td>
                    <td class="py-3 px-3 text-center font-bold text-slate-800 font-mono">{{ getIssuedQty(selected, item) }}</td>
                    <td class="py-3 px-3 text-xs text-slate-600">
                      <template v-for="record in [custodyFor(selected, item.id)]" :key="record?.partRequestItemId ?? item.id">
                        <div v-if="record" class="space-y-0.5">
                          <p class="font-medium text-slate-700">Đủ dùng (chỉ tính phí đã duyệt)</p>
                          <p class="text-[11px] text-slate-400 font-mono">
                            Cấp {{ record.issuedQty }} · Dùng {{ record.usedQty }} · Cần trả kho {{ record.outstandingQty }}
                          </p>
                          <p class="text-[11px] text-slate-400 font-mono">
                            Khai trả {{ record.declaredQty }} · Đã nhận trả {{ record.managerAcceptedQty }} · Còn phải khai {{ partCustodyQuantities(record).remainingToDeclare }}
                          </p>
                          <p v-if="partCustodyQuantities(record).awaitingManager > 0" class="text-[11px] font-medium text-amber-600 font-mono">
                            Chờ nhận {{ partCustodyQuantities(record).awaitingManager }}
                          </p>
                          <div v-if="record.usageRecorded !== false" class="text-[11px] text-slate-500 font-mono">
                            <span>Giá trị linh kiện đã dùng: </span>
                            <FhMoney :amount="item.unitPriceSnapshot * record.usedQty" data-testid="manager-part-used-value" />
                          </div>
                        </div>
                        <div v-else class="space-y-0.5">
                          <p class="text-[11px] text-slate-400 font-mono">
                            Số lượng yêu cầu/cấp {{ item.quantity }} · Đơn giá <FhMoney :amount="item.unitPriceSnapshot" />
                          </p>
                          <p class="text-xs text-slate-600">
                            {{ item.note || (item.usageStatus === 'used' ? 'Đủ dùng (chỉ tính phí đã duyệt)' : getUsageStatusLabel(item.usageStatus)) }} · {{ custodyReadLabel(selected) }}
                          </p>
                        </div>
                      </template>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <p v-else-if="requests.length" class="lg:col-span-7 rounded-2xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500">
          Chọn một yêu cầu để xem chi tiết.
        </p>
      </div>

      <!-- Handover Confirm Dialog -->
      <FhConfirmDialog
        :open="Boolean(handoverTarget)"
        :danger="false"
        title="Xác nhận đã giao linh kiện cho kỹ thuật viên?"
        consequence="Chỉ bấm khi kỹ thuật viên đã cầm đủ các linh kiện dưới đây. Kho sẽ trừ tồn và tạo mã nhận hàng cho kỹ thuật viên."
        confirm-text="Đã giao thực tế"
        :loading="actionLoading"
        @confirm="handoverTarget && confirmPhysicalHandover(handoverTarget)"
        @cancel="handoverTarget = null"
      >
        <dl v-if="handoverTarget" class="space-y-1 text-sm text-slate-800" data-testid="handover-summary">
          <div><dt class="inline text-slate-500">Yêu cầu: </dt><dd class="inline font-mono font-medium">{{ requestCode(handoverTarget) }}</dd></div>
          <div v-if="allocationFor(handoverTarget)?.warehouseName"><dt class="inline text-slate-500">Kho: </dt><dd class="inline">{{ allocationFor(handoverTarget)?.warehouseName }}</dd></div>
          <div>
            <dt class="text-slate-500">Linh kiện:</dt>
            <dd>
              <ul class="mt-0.5 space-y-0.5">
                <li v-for="item in handoverTarget.items" :key="item.id" class="flex justify-between gap-3">
                  <span>{{ item.partNameSnapshot }}</span>
                  <span class="font-mono whitespace-nowrap">x {{ item.quantity }}</span>
                </li>
              </ul>
            </dd>
          </div>
        </dl>
      </FhConfirmDialog>

      <!-- Cancel Confirm Dialog -->
      <FhConfirmDialog
        :open="!!cancelTarget"
        :loading="actionLoading"
        danger
        :title="`Huỷ yêu cầu ${cancelTarget ? requestCode(cancelTarget) : ''}?`"
        consequence="Kỹ thuật viên sẽ không nhận được linh kiện của yêu cầu này."
        confirm-text="Huỷ yêu cầu"
        cancel-text="Giữ lại"
        @confirm="handleCancelRequest"
        @cancel="cancelTarget = null"
      />

      <!-- QR Modal -->
      <Teleport to="body">
      <Transition name="fh-modal">
        <div
          v-if="qrModalRequest"
          class="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-title"
          @click.self="qrModalRequest = null"
          @keydown.esc="qrModalRequest = null"
        >
          <div class="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full p-6 space-y-4">
            <div class="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 id="qr-title" class="text-base font-semibold text-slate-900">Mã bàn giao linh kiện</h3>
                <p class="font-mono text-sm text-slate-500">{{ requestCode(qrModalRequest) }}</p>
              </div>
              <button type="button" class="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-800 cursor-pointer" aria-label="Đóng" @click="qrModalRequest = null">
                <X :size="18" aria-hidden="true" />
              </button>
            </div>

            <div class="flex flex-col items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 p-4">
              <img
                v-if="qrImage"
                :src="qrImage"
                alt="Mã QR bàn giao"
                class="h-48 w-48 rounded-xl border border-slate-200 bg-white p-2 shadow-xs"
              />
              <div class="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2">
                <span class="truncate select-all font-mono text-sm font-semibold text-slate-900">{{ qrModalRequest.qrToken }}</span>
                <button
                  type="button"
                  class="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-200 cursor-pointer"
                  @click="qrModalRequest.qrToken && copyToken(qrModalRequest.qrToken)"
                >
                  <Check v-if="copiedToken" :size="12" class="text-emerald-600" aria-hidden="true" />
                  <Copy v-else :size="12" aria-hidden="true" />
                  {{ copiedToken ? 'Đã chép' : 'Sao chép' }}
                </button>
              </div>
            </div>

            <p class="text-xs sm:text-sm text-slate-500">Kỹ thuật viên quét mã hoặc nhập mã này ở đơn sửa chữa để nhận linh kiện.</p>

            <div class="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <FhButton v-if="canOperate" variant="secondary" size="sm" :disabled="actionLoading" @click="regenerateQr">Tạo lại mã</FhButton>
              <FhButton variant="primary" size="sm" @click="qrModalRequest = null">Đóng</FhButton>
            </div>
          </div>
        </div>
      </Transition>
      </Teleport>

    </div>
  </div>
</template>
