<script setup lang="ts">
// FH-09: a candidate's profile over the matching drawer, read by exact id from the same directory detail as "Tra cứu
// thợ" (same permission, contacts not shown). The candidate list underneath stays as it was: closing returns to it.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ArrowLeft } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhSkeleton from '../FhSkeleton.vue';
import { orderStatusLabel, skillLevelLabel } from './console-labels';
import { smDirectoryApi, type TechnicianDirectoryDetail } from '../../api/sm-directory.api';
import type { MatchingDiagnosticCandidate } from '../../api/sm-matching.api';
import { getHttpStatus } from '../../api/client';
import { useDialogFocus } from '../../composables/useDialogFocus';
import { orderRowText, serviceAreaSummary, workingHoursOn } from '../../pages/console/sm-directory-rows';
import { useAuthStore } from '../../stores/auth';
import { userFacingError } from '../../utils/user-facing-error';

const props = defineProps<{
  candidate: MatchingDiagnosticCandidate | null;
  /** Services of the unit being matched, to mark the candidate's matching skills. */
  serviceNames: string[];
  distanceText: string;
  canInvite: boolean;
}>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'invite'): void }>();

const AVAILABILITY_LABELS: Record<string, string> = {
  receiving: 'Đang nhận việc', paused: 'Tạm dừng nhận việc', off_hours: 'Ngoài giờ làm', time_off: 'Đang nghỉ', no_schedule: 'Chưa có lịch',
};
const VERIFICATION_LABELS: Record<string, string> = {
  verified: 'Đã xác minh', pending: 'Chờ xác minh', rejected: 'Bị từ chối', none: 'Chưa xác minh',
};
const verificationLabel = (value: string) => VERIFICATION_LABELS[value.toLowerCase()] ?? 'Chưa rõ';
const WEEKDAYS = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];

const auth = useAuthStore();
const detail = ref<TechnicianDirectoryDetail | null>(null);
const loading = ref(false);
const error = ref('');
let controller: AbortController | null = null;

async function load() {
  controller?.abort();
  controller = null;
  detail.value = null;
  error.value = '';
  loading.value = false;
  const id = props.candidate?.userId;
  if (!id) return;
  const own = new AbortController();
  controller = own;
  loading.value = true;
  try {
    const fresh = await smDirectoryApi.getTechnician(id, { accessToken: auth.token ?? '', signal: own.signal });
    if (own.signal.aborted) return;
    if (fresh.id !== id) throw new Error('Unexpected technician');
    detail.value = fresh;
  } catch (reason) {
    if (own.signal.aborted) return;
    const status = getHttpStatus(reason);
    error.value = status === 401 || status === 403
      ? 'Bạn không có quyền xem hồ sơ kỹ thuật viên.'
      : status === 404 ? 'Không tìm thấy hồ sơ kỹ thuật viên này.' : userFacingError(reason, 'Chưa tải được hồ sơ. Vui lòng thử lại.');
  } finally {
    if (controller === own) loading.value = false;
  }
}
watch(() => props.candidate?.userId, () => { void load(); }, { immediate: true });
onBeforeUnmount(() => controller?.abort());

const panel = ref<HTMLElement | null>(null);
const { onDialogKeydown } = useDialogFocus(panel, () => props.candidate !== null, () => emit('close'));

const wanted = computed(() => new Set(props.serviceNames.map((name) => name.trim().toLowerCase())));
const skills = computed(() => (detail.value?.skills ?? [])
  .filter((skill) => skill.isActive)
  .map((skill) => ({ ...skill, matches: wanted.value.has(skill.serviceName.trim().toLowerCase()) }))
  .sort((a, b) => Number(b.matches) - Number(a.matches)));
const facts = computed(() => {
  const d = detail.value;
  if (!d) return [];
  const availability = d.availability.certainty === 'unknown' ? 'Chưa xác định' : AVAILABILITY_LABELS[d.availability.state] ?? 'Chưa xác định';
  return [
    { label: 'Đánh giá', value: d.averageRating === null ? 'Chưa có đánh giá' : `${d.averageRating.toFixed(1)}/5 (${d.ratingCount} lượt)` },
    { label: 'Độ tin cậy', value: d.reliabilityScore === null ? 'Chưa có dữ liệu' : String(d.reliabilityScore) },
    { label: 'Điểm uy tín', value: String(d.reputationPoints) },
    { label: 'Đơn hoàn tất', value: d.completedOrdersCount === null ? 'Chưa có dữ liệu' : String(d.completedOrdersCount) },
    { label: 'Kinh nghiệm', value: d.yearsExperience === null ? 'Chưa khai' : `${d.yearsExperience} năm` },
    { label: 'Khoảng cách', value: props.distanceText },
    { label: 'Danh tính', value: verificationLabel(d.identityStatus) },
    { label: 'Nhận việc', value: availability },
  ];
});
const weekHours = computed(() => [1, 2, 3, 4, 5, 6, 0]
  .map((day) => ({ day: WEEKDAYS[day]!, hours: workingHoursOn(detail.value?.schedules ?? [], day) }))
  .filter((row) => row.hours));
</script>

<template>
  <Teleport to="body">
    <Transition name="fh-drawer">
      <div
        v-if="candidate"
        ref="panel"
        class="fixed inset-0 z-[55] flex justify-end bg-ink-950/30"
        role="dialog"
        aria-modal="true"
        aria-labelledby="candidate-profile-title"
        data-testid="candidate-profile"
        @click.self="emit('close')"
        @keydown="onDialogKeydown"
      >
        <section class="fh-drawer-panel flex h-full w-full max-w-xl flex-col border-l border-ink-200 bg-white shadow-(--shadow-e3)">
          <header class="flex items-center gap-2 border-b border-ink-200/80 bg-ink-25 px-4 py-3">
            <button type="button" class="grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-lg text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" aria-label="Quay lại danh sách ứng viên" data-testid="candidate-profile-back" @click="emit('close')">
              <ArrowLeft :size="20" aria-hidden="true" />
            </button>
            <div class="min-w-0">
              <h2 id="candidate-profile-title" class="truncate text-base font-semibold text-ink-900">{{ candidate.fullName }}</h2>
              <p class="truncate text-xs text-ink-500">Hồ sơ kỹ thuật viên<template v-if="candidate.code"> · <span class="font-num">{{ candidate.code }}</span></template></p>
            </div>
          </header>

          <div class="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-4 text-sm">
            <div v-if="loading" class="space-y-4" role="status" aria-label="Đang tải hồ sơ">
              <FhSkeleton height="176px" rounded="md" />
              <FhSkeleton height="72px" rounded="md" />
              <FhSkeleton height="96px" rounded="md" />
            </div>
            <div v-else-if="error" role="alert" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-4 py-3 text-danger-800" data-testid="candidate-profile-error">
              {{ error }}
              <button type="button" class="ml-1 min-h-11 cursor-pointer font-medium text-brand-700 hover:underline" @click="load">Thử lại</button>
            </div>
            <template v-else-if="detail">
              <dl class="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-[var(--radius-sm)] border border-ink-200/80 bg-ink-50/70 px-4 py-3 text-xs" data-testid="candidate-profile-facts">
                <div v-for="fact in facts" :key="fact.label">
                  <dt class="text-ink-500">{{ fact.label }}</dt>
                  <dd class="font-medium text-ink-900">{{ fact.value }}</dd>
                </div>
              </dl>
              <section data-testid="candidate-profile-skills">
                <h3 class="font-semibold text-ink-900">Kỹ năng</h3>
                <ul v-if="skills.length" class="mt-2 divide-y divide-ink-100 text-xs">
                  <li v-for="skill in skills" :key="skill.id" class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                    <span class="text-ink-900">{{ skill.serviceName }}
                      <span v-if="skill.matches" class="ml-1 rounded-full bg-success-50 px-2 py-0.5 font-medium text-success-800">Đúng dịch vụ cần làm</span>
                    </span>
                    <span class="text-ink-500">{{ skillLevelLabel(skill.level) }} · {{ verificationLabel(skill.verificationStatus) }}</span>
                  </li>
                </ul>
                <p v-else class="mt-1 text-xs text-ink-500">Chưa có kỹ năng đang bật.</p>
              </section>
              <section>
                <h3 class="font-semibold text-ink-900">Khu vực nhận việc</h3>
                <p class="mt-1 text-xs text-ink-700">{{ detail.serviceAreas.length ? serviceAreaSummary(detail.serviceAreas) : 'Chưa đăng ký khu vực.' }}<template v-if="detail.serviceRadiusKm !== null"> · Bán kính {{ detail.serviceRadiusKm }} km</template></p>
              </section>
              <section>
                <h3 class="font-semibold text-ink-900">Lịch làm việc</h3>
                <ul v-if="weekHours.length" class="mt-1 grid gap-x-4 gap-y-1 text-xs text-ink-700 sm:grid-cols-2">
                  <li v-for="row in weekHours" :key="row.day">{{ row.day }}: <span class="font-num">{{ row.hours }}</span></li>
                </ul>
                <p v-else class="mt-1 text-xs text-ink-500">Chưa đặt lịch làm việc.</p>
              </section>
              <section v-if="detail.availableSections.orders" data-testid="candidate-profile-orders">
                <h3 class="font-semibold text-ink-900">Lịch sử đơn</h3>
                <p v-if="detail.orderCounts" class="mt-1 text-xs text-ink-700">
                  <span v-for="(count, status) in detail.orderCounts" :key="status" class="mr-3 inline-block">{{ orderStatusLabel(status) }}: <span class="font-num">{{ count }}</span></span>
                </p>
                <ul v-if="detail.recentOrders?.length" class="mt-1 divide-y divide-ink-100 text-xs">
                  <li v-for="order in detail.recentOrders.slice(0, 5)" :key="order.id" class="py-2">
                    <span class="block text-ink-900">{{ orderRowText(order).title }}</span>
                    <span class="block text-ink-500">{{ orderRowText(order).meta }}</span>
                  </li>
                </ul>
                <p v-else class="mt-1 text-xs text-ink-500">Chưa có đơn gần đây.</p>
              </section>
            </template>
          </div>

          <footer class="flex justify-end gap-2 border-t border-ink-200/80 bg-white px-5 py-3">
            <FhButton variant="secondary" size="sm" @click="emit('close')">Quay lại danh sách</FhButton>
            <FhButton v-if="canInvite" size="sm" data-testid="candidate-profile-invite" @click="emit('invite')">Mời kỹ thuật viên</FhButton>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
