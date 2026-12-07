<script setup lang="ts">
/**
 * Chi tiết linh kiện hỏng bảo hành (FixHome Console, Quản lý dịch vụ)
 * Same layout as the order return detail: the manager counts faulty units in, sends them to the
 * manufacturer and records its verdict. The manager never judges the part: the manufacturer does.
 */
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import {
  AlertTriangle, ArrowLeft, Check, CheckCircle2, FileText, History, Layers, Package, PackageCheck, Phone, Truck, Wrench,
} from 'lucide-vue-next';
import FhButton from '../../components/FhButton.vue';
import FhConfirmDialog from '../../components/FhConfirmDialog.vue';
import FhSkeleton from '../../components/FhSkeleton.vue';
import FaultyReceiveModal from '../../components/console/FaultyReceiveModal.vue';
import ManufacturerResultModal from '../../components/console/ManufacturerResultModal.vue';
import { partRequestsApi, type PartRequest, type PartRequestItem } from '../../api/part-requests.api';
import { ordersApi, type ServiceOrderItem } from '../../api/orders.api';
import { useAuthStore } from '../../stores/auth';
import { usePartReturnsRefresh } from '../../composables/usePartReturnsRefresh';
import { getSupportErrorMessage } from './support-cases.utils';
import { vnDateTimeString } from '../../utils/vn-time';
import {
  buildFaultyHistory, faultyBucketLabels, faultyBucketOf, faultyBucketTone, faultyDueText, faultyMissingUnits, faultyPartStatusLabels,
  faultyPartStatusTones, faultyProgress, faultyStatusOf, faultySteps, faultyToneClasses, isFaultyOverdue,
} from '../../utils/warranty-claim';

type Tab = 'items' | 'history' | 'notes';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canOperate = computed(() => auth.hasRole('SERVICE_MANAGER'));
const requestId = computed(() => String(route.params.requestId || ''));

const loading = ref(true);
const loadError = ref<string | null>(null);
const request = ref<PartRequest | null>(null);
const order = ref<ServiceOrderItem | null>(null);
const activeTab = ref<Tab>('items');
const picked = ref<string[]>([]);

const receiveRequest = ref<PartRequest | null>(null);
const resultRequest = ref<PartRequest | null>(null);
const resultItems = ref<PartRequestItem[]>([]);
const shipOpen = ref(false);
const shipping = ref(false);

const tabs: { key: Tab; label: string }[] = [
  { key: 'items', label: 'Danh sách linh kiện' },
  { key: 'history', label: 'Lịch sử xử lý' },
  { key: 'notes', label: 'Ghi chú' },
];

const code = computed(() => (request.value ? `PR-${request.value.id.substring(0, 8).toUpperCase()}` : ''));
const technician = computed(() => order.value?.technician ?? null);
const steps = computed(() => (request.value ? faultySteps(request.value) : []));
const stepDone = (i: number) => steps.value[i]?.done ?? false;
const overdue = computed(() => !!request.value && isFaultyOverdue(request.value));
const history = computed(() => (request.value ? buildFaultyHistory(request.value) : []));
const progress = computed(() => (request.value ? faultyProgress(request.value) : { got: 0, total: 0, pct: 0 }));
const countBy = (status: PartRequestItem['faultyStatus']) =>
  (request.value?.items ?? []).filter((i) => faultyStatusOf(i) === status).reduce((sum, i) => sum + (i.faultyReceivedQty || i.quantity), 0);
const notes = computed(() => {
  const r = request.value;
  if (!r) return [];
  return [
    r.faultyInspectionNote,
    ...r.items.filter((i) => i.faultyResultNote).map((i) => `${i.partNameSnapshot}: ${i.faultyResultNote}`),
  ].filter((n): n is string => !!n);
});
const evidence = computed(() => (request.value?.items ?? []).flatMap((i) => i.faultyResultEvidence ?? []));

const selectable = (item: PartRequestItem) => ['partial', 'received', 'sent_to_manufacturer'].includes(faultyStatusOf(item));
const pickedItems = computed(() => (request.value?.items ?? []).filter((i) => picked.value.includes(i.id)));
const canReceive = computed(() => !!request.value && request.value.items.some((i) => ['awaiting', 'partial'].includes(faultyStatusOf(i)) && i.quantity > (i.faultyReceivedQty ?? 0)));
const canShip = computed(() => pickedItems.value.length > 0 && pickedItems.value.every((i) => ['partial', 'received'].includes(faultyStatusOf(i))));
const canJudge = computed(() => pickedItems.value.length > 0 && pickedItems.value.every((i) => faultyStatusOf(i) === 'sent_to_manufacturer'));

const load = async () => {
  if (!requestId.value) {
    loadError.value = 'Mã yêu cầu không hợp lệ.';
    loading.value = false;
    return;
  }
  // Only the first load shows the skeleton: a refresh after an action must not blank the page.
  if (!request.value) loading.value = true;
  loadError.value = null;
  try {
    const found = await partRequestsApi.getById(requestId.value);
    request.value = found;
    if (!order.value || order.value.id !== found.serviceOrderId) {
      order.value = await ordersApi.getOrder(found.serviceOrderId).catch(() => null);
    }
  } catch {
    if (!request.value) loadError.value = 'Không tải được chi tiết linh kiện hỏng. Vui lòng thử lại sau.';
    else toast.error('Chưa làm mới được dữ liệu.');
  } finally {
    loading.value = false;
  }
};

const replace = (updated: PartRequest) => {
  request.value = updated;
  picked.value = [];
};

const onReceived = (updated: PartRequest) => {
  receiveRequest.value = null;
  replace(updated);
  toast.success('Đã xác nhận nhận linh kiện hỏng.');
};

const ship = async () => {
  if (!request.value || shipping.value) return;
  shipping.value = true;
  try {
    replace(await partRequestsApi.sendFaultyToManufacturer(request.value.id, { itemIds: picked.value }));
    shipOpen.value = false;
    toast.success('Đã chuyển sang trạng thái gửi hãng.');
  } catch (reason) {
    toast.error(getSupportErrorMessage(reason, 'Chưa gửi hãng được. Vui lòng thử lại.'));
  } finally {
    shipping.value = false;
  }
};

const openResult = () => {
  if (!request.value) return;
  resultRequest.value = request.value;
  resultItems.value = pickedItems.value;
};
const onJudged = (updated: PartRequest) => {
  resultRequest.value = null;
  resultItems.value = [];
  replace(updated);
  toast.success('Đã ghi kết quả của hãng.');
};

usePartReturnsRefresh(() => load(), { active: ref(true) });
onMounted(() => void load());
</script>

<template>
  <div class="space-y-6 pb-12 animate-fade-in" aria-label="Chi tiết linh kiện hỏng bảo hành">
    <nav class="flex items-center gap-2 text-xs text-ink-500" aria-label="Breadcrumb">
      <router-link
        to="/console/part-returns"
        class="inline-flex min-h-8 items-center gap-1.5 rounded font-medium text-ink-600 transition-colors hover:text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <ArrowLeft :size="14" aria-hidden="true" />
        Hoàn trả linh kiện
      </router-link>
      <span aria-hidden="true">/</span>
      <span class="font-medium text-ink-800">Linh kiện hỏng bảo hành</span>
    </nav>

    <header class="animate-slide-up">
      <h1 class="text-2xl font-bold tracking-tight text-ink-900">Chi tiết linh kiện hỏng bảo hành</h1>
      <p class="mt-1 text-sm text-ink-500">Theo dõi linh kiện hỏng từ lúc thợ nộp về kho đến khi hãng có kết quả.</p>
    </header>

    <div v-if="loading" class="space-y-6" aria-busy="true">
      <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
        <FhSkeleton height="130px" rounded="md" />
        <FhSkeleton height="130px" rounded="md" />
        <FhSkeleton height="130px" rounded="md" />
      </div>
      <div class="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <FhSkeleton height="400px" rounded="md" class="lg:col-span-2" />
        <FhSkeleton height="400px" rounded="md" />
      </div>
    </div>

    <div
      v-else-if="loadError"
      role="alert"
      class="flex flex-col items-center justify-center rounded-xl border border-danger-200 bg-white p-12 text-center"
    >
      <AlertTriangle :size="36" class="mb-3 text-danger-600" aria-hidden="true" />
      <h3 class="text-base font-semibold text-ink-900">{{ loadError }}</h3>
      <p class="mb-4 mt-1 text-xs text-ink-500">Vui lòng kiểm tra lại kết nối hoặc quyền truy cập.</p>
      <FhButton variant="secondary" size="md" @click="load">Thử lại</FhButton>
    </div>

    <template v-else-if="request">
      <section class="animate-slide-up-delay-1 grid grid-cols-1 items-stretch gap-4 md:grid-cols-3" aria-label="Thông tin tổng quan">
        <!-- Card 1: Yêu cầu bảo hành -->
        <div class="flex flex-col justify-between rounded-xl border border-ink-200/90 bg-white p-5 shadow-(--shadow-e1)">
          <div class="flex items-start gap-3.5">
            <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-brand-100 bg-brand-50 text-brand-600">
              <Wrench :size="22" aria-hidden="true" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-xs font-medium text-ink-500">Yêu cầu bảo hành</span>
                <span class="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold" :class="faultyBucketTone(request)">
                  {{ faultyBucketLabels[faultyBucketOf(request)] }}
                </span>
              </div>
              <h2 class="mt-0.5 truncate font-num text-base font-bold text-ink-900">{{ code }}</h2>
            </div>
          </div>
          <div class="mt-4 space-y-1.5 border-t border-ink-100 pt-3 text-xs">
            <div class="flex items-center gap-2 text-ink-600">
              <span class="text-ink-400">Đơn sửa chữa:</span>
              <router-link
                :to="`/console/orders/${request.serviceOrderId}`"
                class="truncate rounded font-num font-medium text-ink-900 hover:text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >{{ order?.code || 'Xem đơn' }}</router-link>
            </div>
            <div v-if="order?.serviceName" class="flex items-center gap-2 text-ink-600">
              <span class="text-ink-400">Dịch vụ:</span>
              <strong class="truncate font-medium text-ink-900">{{ order.serviceName }}</strong>
            </div>
            <div class="flex items-center gap-2 text-ink-600">
              <span class="text-ink-400">Hạn nộp:</span>
              <span class="font-num font-medium" :class="overdue ? 'text-danger-700' : 'text-ink-800'">
                {{ request.faultyReturnDueAt ? vnDateTimeString(request.faultyReturnDueAt) : '—' }}
              </span>
            </div>
            <router-link
              v-if="request.warrantyClaimId"
              :to="`/console/warranty/${request.warrantyClaimId}`"
              class="inline-block rounded font-medium text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >Xem yêu cầu bảo hành</router-link>
          </div>
        </div>

        <!-- Card 2: Kỹ thuật viên -->
        <div class="flex flex-col justify-between rounded-xl border border-ink-200/90 bg-white p-5 shadow-(--shadow-e1)">
          <div class="flex items-start gap-3.5">
            <div class="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-ink-200 bg-ink-100 font-bold text-ink-700">
              <img v-if="technician?.avatarUrl" :src="technician.avatarUrl" :alt="technician.fullName" class="h-full w-full object-cover" />
              <span v-else>{{ (technician?.fullName || '?').charAt(0) }}</span>
            </div>
            <div class="min-w-0 flex-1">
              <span class="text-xs font-medium text-ink-500">Kỹ thuật viên</span>
              <h3 class="truncate text-base font-bold text-ink-900">{{ technician?.fullName || 'Chưa có thông tin' }}</h3>
            </div>
          </div>
          <div v-if="technician?.phoneNumber" class="mt-4 space-y-1.5 border-t border-ink-100 pt-3 text-xs">
            <div class="flex items-center gap-2 text-ink-600">
              <Phone :size="13" class="text-ink-400" aria-hidden="true" />
              <span class="font-num font-medium text-ink-800">{{ technician.phoneNumber }}</span>
            </div>
          </div>
        </div>

        <!-- Card 3: Tiến trình -->
        <div class="flex flex-col justify-between rounded-xl border border-ink-200/90 bg-white p-5 shadow-(--shadow-e1)">
          <h3 class="text-xs font-bold uppercase tracking-wider text-ink-500">Tiến trình xử lý linh kiện hỏng</h3>
          <ol class="relative mt-4 flex items-start justify-between" aria-label="Tiến trình">
            <div class="absolute left-3 right-3 top-3.5 -z-0 h-0.5 bg-ink-200" aria-hidden="true"></div>
            <div
              class="absolute left-3 top-3.5 -z-0 h-0.5 bg-brand-600 transition-all duration-300"
              aria-hidden="true"
              :style="{ width: `calc((100% - 1.5rem) * ${stepDone(3) ? 1 : stepDone(2) ? 2 / 3 : stepDone(1) ? 1 / 3 : 0})` }"
            ></div>
            <li
              v-for="(step, index) in steps"
              :key="step.label"
              class="relative z-10 flex flex-col items-center text-center"
              :aria-current="step.current ? 'step' : undefined"
            >
              <div
                class="flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition-colors"
                :class="
                  step.done
                    ? index === 3 ? 'bg-success-600 text-white' : 'bg-brand-600 text-white'
                    : step.current
                      ? overdue && index === 0 ? 'border-2 border-danger-600 bg-white text-danger-700 ring-3 ring-danger-100' : 'border-2 border-brand-600 bg-white text-brand-600 ring-3 ring-brand-100'
                      : 'border border-ink-300 bg-white text-ink-400'
                "
              >
                <Check v-if="step.done" :size="14" stroke-width="3" aria-hidden="true" />
                <span v-else>{{ index + 1 }}</span>
              </div>
              <span class="mt-1.5 text-[11px] font-semibold text-ink-800">{{ step.label }}</span>
            </li>
          </ol>
        </div>
      </section>

      <p
        v-if="overdue"
        role="alert"
        class="flex items-start gap-2 rounded-xl border border-danger-200 bg-danger-50 px-4 py-3 text-xs text-danger-800"
      >
        <AlertTriangle :size="14" class="mt-0.5 shrink-0" aria-hidden="true" />
        <span>{{ faultyDueText(request) }}. Xác nhận đã nhận sẽ hoàn lại ví phần tương ứng.</span>
      </p>

      <section class="grid grid-cols-1 items-start gap-6 lg:grid-cols-3" aria-label="Nội dung chi tiết">
        <div class="space-y-4 lg:col-span-2">
          <div class="flex items-center gap-6 border-b border-ink-200" role="tablist" aria-label="Nội dung chi tiết">
            <button
              v-for="tab in tabs"
              :key="tab.key"
              type="button"
              role="tab"
              :aria-selected="activeTab === tab.key"
              class="relative min-h-11 cursor-pointer rounded-t text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              :class="activeTab === tab.key ? 'text-brand-600' : 'text-ink-500 hover:text-ink-800'"
              @click="activeTab = tab.key"
            >
              {{ tab.label }}<template v-if="tab.key === 'items'"> ({{ request.items.length }})</template>
              <span v-if="activeTab === tab.key" class="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-brand-600"></span>
            </button>
          </div>

          <!-- Tab: Danh sách linh kiện -->
          <div v-if="activeTab === 'items'" class="overflow-hidden rounded-xl border border-ink-200/90 bg-white shadow-(--shadow-e1)" role="tabpanel">
            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs">
                <thead class="border-b border-ink-100 bg-ink-50/70 text-[11px] font-semibold uppercase tracking-wider text-ink-600">
                  <tr>
                    <th v-if="canOperate" class="w-10 py-3.5 pl-4 pr-2"><span class="sr-only">Chọn</span></th>
                    <th class="py-3.5 pl-4 pr-2 w-10">#</th>
                    <th class="px-3 py-3.5">Linh kiện</th>
                    <th class="px-3 py-3.5 text-center">Cần nộp</th>
                    <th class="px-3 py-3.5 text-center">Đã nhận</th>
                    <th class="px-3 py-3.5 text-center">Còn thiếu</th>
                    <th class="px-3 py-3.5 text-center">Trạng thái</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-ink-100">
                  <tr v-for="(item, index) in request.items" :key="item.id" class="transition-colors hover:bg-ink-50/60">
                    <td v-if="canOperate" class="py-3.5 pl-4 pr-2">
                      <input
                        v-if="selectable(item)"
                        v-model="picked"
                        type="checkbox"
                        :value="item.id"
                        class="size-4 accent-brand-600"
                        :aria-label="`Chọn ${item.partNameSnapshot}`"
                      />
                    </td>
                    <td class="py-3.5 pl-4 pr-2 font-num font-medium text-ink-500">{{ index + 1 }}</td>
                    <td class="px-3 py-3.5">
                      <div class="flex items-center gap-3">
                        <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-ink-200 bg-ink-100 text-ink-600">
                          <Package :size="18" aria-hidden="true" />
                        </div>
                        <div class="min-w-0 break-words font-semibold text-ink-900">{{ item.partNameSnapshot }}</div>
                      </div>
                    </td>
                    <td class="px-3 py-3.5 text-center font-num font-medium text-ink-900">{{ item.quantity }}</td>
                    <td class="px-3 py-3.5 text-center font-num font-medium text-ink-900">{{ item.faultyReceivedQty ?? 0 }}</td>
                    <td
                      class="px-3 py-3.5 text-center font-num font-bold"
                      :class="item.quantity - (item.faultyReceivedQty ?? 0) > 0 ? 'text-warning-800' : 'text-ink-400'"
                    >{{ item.quantity - (item.faultyReceivedQty ?? 0) }}</td>
                    <td class="px-3 py-3.5 text-center">
                      <span
                        class="inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                        :class="faultyToneClasses[faultyPartStatusTones[faultyStatusOf(item)]]"
                      >{{ faultyPartStatusLabels[faultyStatusOf(item)] }}</span>
                    </td>
                  </tr>
                </tbody>
                <tfoot class="border-t-2 border-ink-200 bg-ink-50/60 font-semibold text-ink-900">
                  <tr>
                    <td :colspan="canOperate ? 4 : 3" class="py-3 pl-4 text-xs font-bold">Tổng cộng</td>
                    <td class="px-3 py-3 text-center font-num">{{ progress.total }}</td>
                    <td class="px-3 py-3 text-center font-num">{{ progress.got }}</td>
                    <td class="px-3 py-3 text-center font-num font-bold text-warning-800">{{ faultyMissingUnits(request) }}</td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          <!-- Tab: Lịch sử xử lý -->
          <div v-else-if="activeTab === 'history'" class="rounded-xl border border-ink-200/90 bg-white p-5 shadow-(--shadow-e1)" role="tabpanel">
            <h4 class="mb-4 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-500">
              <History :size="15" class="text-brand-600" aria-hidden="true" />
              Tiến trình và lịch sử xử lý
            </h4>
            <div v-if="!history.length" class="py-8 text-center text-xs text-ink-500">Chưa có lịch sử xử lý.</div>
            <ol v-else class="relative ml-3 space-y-6 border-l border-ink-200">
              <li v-for="h in history" :key="h.id" class="ml-6">
                <span
                  class="absolute -left-2.5 flex h-5 w-5 items-center justify-center rounded-full ring-4 ring-white"
                  :class="faultyToneClasses[h.tone]"
                >
                  <CheckCircle2 :size="12" aria-hidden="true" />
                </span>
                <div class="flex items-center justify-between gap-4">
                  <h5 class="text-xs font-bold text-ink-900">{{ h.action }}</h5>
                  <time class="font-num text-[11px] text-ink-400">{{ vnDateTimeString(h.at) }}</time>
                </div>
                <p v-if="h.description" class="mt-0.5 text-xs text-ink-600">{{ h.description }}</p>
                <div v-if="h.partName" class="mt-1 flex items-center gap-2 text-[11px] text-ink-500">
                  <span class="font-medium text-ink-700">{{ h.partName }}</span>
                  <span v-if="h.quantity" class="font-num font-semibold">· SL: {{ h.quantity }}</span>
                </div>
              </li>
            </ol>
          </div>

          <!-- Tab: Ghi chú -->
          <div v-else class="space-y-4 rounded-xl border border-ink-200/90 bg-white p-5 shadow-(--shadow-e1)" role="tabpanel">
            <h4 class="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-500">
              <FileText :size="15" class="text-brand-600" aria-hidden="true" />
              Ghi chú liên quan
            </h4>
            <div v-if="!notes.length && !evidence.length" class="py-6 text-center text-xs text-ink-500">Chưa có ghi chú nào.</div>
            <ul v-if="notes.length" class="divide-y divide-ink-100 text-xs text-ink-700">
              <li v-for="(n, idx) in notes" :key="idx" class="flex items-start gap-2 py-2.5">
                <span class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" aria-hidden="true"></span>
                <span class="text-pretty">{{ n }}</span>
              </li>
            </ul>
            <div v-if="evidence.length" class="flex flex-wrap gap-2">
              <a v-for="(src, idx) in evidence" :key="src" :href="src" target="_blank" rel="noopener" class="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                <img :src="src" :alt="`Ảnh bằng chứng ${idx + 1}`" class="h-20 w-20 rounded-lg border border-ink-200 object-cover" loading="lazy" />
              </a>
            </div>
          </div>
        </div>

        <!-- Sidebar -->
        <div class="space-y-4">
          <div class="space-y-4 rounded-xl border border-ink-200/90 bg-white p-5 shadow-(--shadow-e1)">
            <h4 class="text-xs font-bold uppercase tracking-wider text-ink-500">Tổng quan linh kiện hỏng</h4>
            <div class="space-y-3 text-xs">
              <div class="flex items-center justify-between border-b border-ink-100 pb-2">
                <span class="flex items-center gap-2 text-ink-600"><Package :size="16" class="text-ink-400" aria-hidden="true" />Tổng cần nộp</span>
                <span class="font-num text-sm font-bold text-ink-900">{{ progress.total }}</span>
              </div>
              <div class="flex items-center justify-between border-b border-ink-100 pb-2">
                <span class="flex items-center gap-2 text-ink-600"><PackageCheck :size="16" class="text-ink-400" aria-hidden="true" />Kho đã nhận</span>
                <span class="font-num text-sm font-bold text-ink-900">{{ progress.got }}</span>
              </div>
              <div class="flex items-center justify-between border-b border-ink-100 pb-2">
                <span class="flex items-center gap-2 text-ink-600"><Truck :size="16" class="text-ink-400" aria-hidden="true" />Đã gửi hãng</span>
                <span class="font-num text-sm font-bold text-ink-900">{{ countBy('sent_to_manufacturer') }}</span>
              </div>
              <div class="flex items-center justify-between border-b border-ink-100 pb-2">
                <span class="flex items-center gap-2 text-ink-600"><CheckCircle2 :size="16" class="text-success-600" aria-hidden="true" />Hãng chấp nhận</span>
                <span class="font-num text-sm font-bold text-ink-900">{{ countBy('manufacturer_accepted') }}</span>
              </div>
              <div class="flex items-center justify-between border-b border-ink-100 pb-2">
                <span class="flex items-center gap-2 text-ink-600"><AlertTriangle :size="16" class="text-danger-600" aria-hidden="true" />Hãng từ chối</span>
                <span class="font-num text-sm font-bold text-ink-900">{{ countBy('manufacturer_rejected') }}</span>
              </div>
              <div class="flex items-center justify-between pt-1">
                <span class="flex items-center gap-2 font-semibold text-warning-800"><Layers :size="16" class="text-warning-600" aria-hidden="true" />Còn thiếu</span>
                <span class="font-num text-base font-bold text-warning-800">{{ faultyMissingUnits(request) }}</span>
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-3 pt-2">
            <template v-if="canOperate">
              <FhButton variant="primary" size="md" class="w-full justify-center text-xs font-semibold" :disabled="!canReceive" @click="receiveRequest = request">
                <PackageCheck :size="15" class="mr-1.5" aria-hidden="true" /> Xác nhận đã nhận
              </FhButton>
              <FhButton variant="secondary" size="md" class="w-full justify-center text-xs font-semibold" :disabled="!canShip" @click="shipOpen = true">
                <Truck :size="15" class="mr-1.5" aria-hidden="true" /> Gửi hãng
              </FhButton>
              <FhButton variant="secondary" size="md" class="w-full justify-center text-xs font-semibold" :disabled="!canJudge" @click="openResult">
                Ghi kết quả hãng
              </FhButton>
              <p class="text-xs text-ink-500">Tick các linh kiện đã nhận để gửi hãng, hoặc đã gửi để ghi kết quả của hãng.</p>
            </template>
            <FhButton variant="ghost" size="md" class="w-full justify-center text-xs font-semibold" @click="router.push('/console/part-returns')">
              <ArrowLeft :size="15" class="mr-1.5" aria-hidden="true" /> Quay lại
            </FhButton>
          </div>
        </div>
      </section>
    </template>

    <FaultyReceiveModal :request="receiveRequest" @close="receiveRequest = null" @done="onReceived" />
    <ManufacturerResultModal :request="resultRequest" :items="resultItems" @close="resultRequest = null; resultItems = []" @done="onJudged" />
    <FhConfirmDialog
      :open="shipOpen"
      title="Gửi linh kiện hỏng cho hãng?"
      :consequence="`${pickedItems.map((i) => `${i.partNameSnapshot} × ${i.faultyReceivedQty ?? 0}`).join(', ')} sẽ chuyển sang trạng thái đã gửi hãng và không nhận bù thêm được nữa.`"
      confirm-text="Gửi hãng"
      :danger="false"
      :loading="shipping"
      @confirm="ship"
      @cancel="shipOpen = false"
    />
  </div>
</template>
