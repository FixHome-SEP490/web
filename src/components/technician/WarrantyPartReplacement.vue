<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { Camera, X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import CameraCapture from './CameraCapture.vue';
import { getSupportErrorMessage } from '../../pages/console/support-cases.utils';
import { partWarrantyLabel } from '../../utils/part-warranty';
import { replaceableParts, replacementMissing, type OldPartDisposition } from '../../utils/warranty-part-replacement';
import {
  warrantyClaimsApi,
  type PartReplacementPatch,
  type PartReplacementPhotoType,
  type PartReplacementView,
  type StaffWarrantyClaim,
} from '../../api/warranty-claims.api';

/**
 * "Thay linh kiện" of a warranty visit, same steps and rules as the app: open the record of the new part, photograph the
 * old, new and installed part, then finish it. The server then marks the old record "replaced", which is what lets the
 * technician report the visit done. What is typed is saved as it goes, so an unfinished record comes back as it was left.
 */
const props = defineProps<{ claim: StaffWarrantyClaim }>();
const emit = defineEmits<{ (e: 'changed', claim: StaffWarrantyClaim): void; (e: 'busy', busy: boolean): void }>();

type Part = NonNullable<StaffWarrantyClaim['originalPartRecords']>[number];
// A part just recorded stays off the list even while the claim could not be read again.
const finishedIds = ref<string[]>([]);
const parts = computed(() => replaceableParts(props.claim).filter((part) => !finishedIds.value.includes(part.id)));
// A claim handed to another technician is paid for the part, so the server needs its real price and receipt.
const paid = computed(() => (props.claim.handoverCount ?? 0) >= 1);

const target = ref<Part | null>(null);
const record = ref<PartReplacementView | null>(null);
const bought = computed(() => target.value?.source !== 'customer_supplied');
const needsReceipt = computed(() => (paid.value && bought.value) || !!record.value?.receiptRequired);

const name = ref('');
const brandModel = ref('');
const price = ref('');
const warrantyDays = ref('');
const serial = ref('');
const noSerial = ref(false);
const noOldPart = ref(false);
const noOldPartReason = ref('');
const disposition = ref<OldPartDisposition | null>(null);
const receiptAmount = ref('');

const busy = ref(false);
const saving = ref(0);
const error = ref('');
/** The record is finished on the server but the claim could not be read again. */
const reloadPending = ref(false);
const camera = ref<PartReplacementPhotoType | null>(null);
watch(busy, (value) => emit('busy', value));

const digits = (value: string) => value.replace(/\D/g, '');
const beginBlocked = computed(() => {
  if (!name.value.trim()) return 'Hãy ghi tên linh kiện mới.';
  if (paid.value && bought.value && !(Number(digits(price.value)) > 0)) return 'Hãy ghi giá linh kiện bạn đã mua.';
  if (bought.value && !/^\d+$/.test(warrantyDays.value.trim())) return 'Hãy ghi số ngày bạn bảo hành linh kiện mới (0 nếu không bảo hành).';
  if (bought.value && Number(warrantyDays.value) > 3650) return 'Số ngày bảo hành tối đa là 3650.';
  return '';
});
const missing = computed(() => (record.value
  ? replacementMissing(record.value, {
      noOldPart: noOldPart.value, noOldPartReason: noOldPartReason.value, disposition: disposition.value,
      serial: serial.value, noSerial: noSerial.value,
    }, needsReceipt.value, digits(receiptAmount.value))
  : []));

const nameInput = ref<HTMLInputElement | null>(null);
async function open(part: Part) {
  if (busy.value) return;
  target.value = part;
  record.value = null;
  name.value = part.name;
  brandModel.value = part.brandModel ?? '';
  price.value = '';
  warrantyDays.value = '';
  error.value = '';
  await nextTick();
  nameInput.value?.focus();
}
function closeForm() {
  flushTimers();
  target.value = null;
  record.value = null;
  error.value = '';
}

async function run(work: () => Promise<void>, fallback: string) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await work();
  } catch (reason) {
    error.value = getSupportErrorMessage(reason, fallback);
  } finally {
    busy.value = false;
  }
}

function begin() {
  const part = target.value;
  if (!part || beginBlocked.value) return;
  void run(async () => {
    const view = await warrantyClaimsApi.startPartReplacement(props.claim.id, {
      replacesId: part.id,
      name: name.value.trim(),
      brandModel: brandModel.value.trim() || null,
      ...(paid.value && bought.value ? { referencePriceVnd: Number(digits(price.value)) } : {}),
      ...(bought.value ? { warrantyDays: Number(warrantyDays.value) } : {}),
    });
    record.value = view;
    // A record left unfinished comes back with what was already typed.
    serial.value = view.serial ?? '';
    noSerial.value = view.noSerial;
    noOldPart.value = view.noOldPart;
    noOldPartReason.value = view.noOldPartReason ?? '';
    disposition.value = view.oldPartDisposition;
    receiptAmount.value = view.receiptAmountVnd ? String(view.receiptAmountVnd) : '';
  }, 'Chưa mở được hồ sơ linh kiện thay thế. Vui lòng thử lại.');
}

// Autosave: choices at once, typed text shortly after the last key or on leaving the field.
const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; send: () => void }>();
const inFlight = new Set<Promise<void>>();
async function saveNow(claimId: string, recordId: string, patch: PartReplacementPatch) {
  saving.value += 1;
  try {
    await warrantyClaimsApi.savePartReplacement(claimId, recordId, patch);
  } catch (reason) {
    if (record.value?.id === recordId) error.value = getSupportErrorMessage(reason, 'Chưa lưu được thay đổi. Vui lòng thử lại.');
  } finally {
    saving.value -= 1;
  }
}
function save(key: string, patch: PartReplacementPatch, delay = 0) {
  const current = record.value;
  if (!current) return;
  const claimId = props.claim.id;
  cancelTimer(key);
  const send = () => { pending.delete(key); const job = saveNow(claimId, current.id, patch); inFlight.add(job); void job.finally(() => inFlight.delete(job)); };
  if (!delay) { send(); return; }
  pending.set(key, { timer: setTimeout(send, delay), send });
}
function cancelTimer(key: string) {
  const item = pending.get(key);
  if (item) clearTimeout(item.timer);
  pending.delete(key);
}
/** Leaving a field saves what is still waiting there; an unchanged field sends nothing. */
function flush(key: string) {
  const item = pending.get(key);
  if (item) { clearTimeout(item.timer); item.send(); }
}
/** Leaving the form keeps what was just typed. */
function flushTimers() {
  for (const item of [...pending.values()]) { clearTimeout(item.timer); item.send(); }
}
/** Finishing or dropping the record sends everything itself (or needs nothing), so a late autosave must not follow it. */
function dropTimers() {
  for (const key of [...pending.keys()]) cancelTimer(key);
}
onBeforeUnmount(flushTimers);

const TYPING_MS = 700;
const saveSerial = (delay = 0) => save('serial', { noSerial: false, serial: serial.value.trim() || null }, delay);
function saveReason(delay = 0) {
  // The server refuses "no old part" without a reason, so it is only saved with one.
  if (noOldPartReason.value.trim()) save('old', { noOldPart: true, noOldPartReason: noOldPartReason.value.trim() }, delay);
  else cancelTimer('old');
}
function saveReceipt(delay = 0) {
  const amount = Number(digits(receiptAmount.value));
  if (amount > 0) save('receipt', { receiptAmountVnd: amount }, delay);
  else cancelTimer('receipt');
}
function toggleNoOldPart() {
  if (noOldPart.value) saveReason();
  else save('old', { noOldPart: false, ...(disposition.value ? { oldPartDisposition: disposition.value } : {}) });
}
function toggleNoSerial() {
  if (noSerial.value) save('serial', { noSerial: true });
  else saveSerial();
}

const PHOTO_KEY = { part_old: 'partOld', part_new: 'partNew', part_installed: 'partInstalled', part_receipt: 'partReceipt' } as const;
const PHOTO_TITLE: Record<PartReplacementPhotoType, string> = {
  part_old: 'Ảnh linh kiện cũ đã tháo',
  part_new: 'Ảnh linh kiện mới',
  part_installed: 'Ảnh đã lắp vào thiết bị kèm tem',
  part_receipt: 'Ảnh hóa đơn mua linh kiện',
};
const MAX_PHOTOS = 5;
const photosOf = (type: PartReplacementPhotoType) => record.value?.photos[PHOTO_KEY[type]] ?? [];
// Steps of the form; the receipt step only when the server asks for it.
const steps = computed(() => [
  { type: 'part_old' as const, title: 'Linh kiện cũ đã tháo', hint: 'Chụp linh kiện vừa tháo ra và chọn người giữ.' },
  { type: 'part_new' as const, title: 'Linh kiện mới', hint: 'Chụp nhãn, model của linh kiện mới và nhập số serial.' },
  { type: 'part_installed' as const, title: 'Đã lắp vào thiết bị', hint: 'Chụp vị trí lắp kèm tem của kỹ thuật viên.' },
  ...(needsReceipt.value ? [{ type: 'part_receipt' as const, title: 'Hóa đơn mua linh kiện', hint: 'Chụp hóa đơn và nhập đúng số tiền trên hóa đơn.' }] : []),
]);

function onCapture(captured: File | File[]) {
  const file = Array.isArray(captured) ? captured[0] : captured;
  const type = camera.value;
  camera.value = null;
  const current = record.value;
  if (!file || !type || !current) return;
  void run(async () => {
    record.value = await warrantyClaimsApi.uploadPartReplacementPhoto(props.claim.id, current.id, type, file);
  }, 'Chưa tải được ảnh lên. Vui lòng chụp lại.');
}
function removePhoto(evidenceId: string) {
  const current = record.value;
  if (!current) return;
  void run(async () => {
    record.value = await warrantyClaimsApi.deletePartReplacementPhoto(props.claim.id, current.id, evidenceId);
  }, 'Chưa xóa được ảnh này. Vui lòng thử lại.');
}

function finish() {
  const current = record.value;
  if (!current || missing.value.length) return;
  dropTimers();
  void run(async () => {
    await Promise.all(inFlight); // an autosave landing after the record is finished would be refused
    await warrantyClaimsApi.installPartReplacement(props.claim.id, current.id, {
      noSerial: noSerial.value,
      serial: noSerial.value ? null : serial.value.trim(),
      noOldPart: noOldPart.value,
      noOldPartReason: noOldPart.value ? noOldPartReason.value.trim() : null,
      oldPartDisposition: noOldPart.value ? null : disposition.value,
      ...(needsReceipt.value ? { receiptAmountVnd: Number(digits(receiptAmount.value)) } : {}),
    });
    if (target.value) finishedIds.value.push(target.value.id);
    target.value = null;
    record.value = null;
    reloadPending.value = true;
    await reload();
  }, 'Chưa hoàn tất được hồ sơ linh kiện. Vui lòng thử lại.');
}
const RELOAD_FAILED = 'Đã lưu hồ sơ linh kiện mới nhưng chưa tải lại được yêu cầu bảo hành.';
async function reload() {
  let fresh: StaffWarrantyClaim;
  try {
    fresh = await warrantyClaimsApi.get(props.claim.id);
  } catch {
    error.value = RELOAD_FAILED;
    return;
  }
  reloadPending.value = false;
  emit('changed', fresh);
}

const askingDiscard = ref(false);
function discard() {
  const current = record.value;
  if (!current) return;
  askingDiscard.value = false;
  dropTimers();
  void run(async () => {
    await Promise.all(inFlight);
    await warrantyClaimsApi.discardPartReplacement(props.claim.id, current.id);
    closeForm();
  }, 'Chưa bỏ được bản ghi. Vui lòng thử lại.');
}
const partMeta = (part: Part) => [
  part.noSerial ? 'Không có serial' : part.serial || 'Chưa có serial',
  part.source ? partWarrantyLabel({ source: part.source, warrantyDays: part.warrantyDays }) : null,
].filter(Boolean).join(' · ');
const inputClass = 'w-full h-[44px] px-3 bg-white border border-ink-300 rounded-[var(--radius-sm)] text-sm';
</script>

<template>
  <div v-if="parts.length || reloadPending" class="space-y-2" data-testid="warranty-part-replacement">
    <p class="text-xs text-ink-600">Thay linh kiện mới trong lượt này? Ghi hồ sơ linh kiện mới, hồ sơ cũ được giữ lại để đối chiếu.</p>
    <div v-for="part in parts" :key="part.id" class="rounded-xl border border-ink-200 bg-white p-3 space-y-3">
      <div class="flex items-center gap-3">
        <div class="min-w-0 flex-1">
          <p class="text-sm font-semibold text-ink-900 break-words">{{ part.name }}</p>
          <p class="text-xs text-ink-600">{{ partMeta(part) }}</p>
        </div>
        <FhButton v-if="target?.id !== part.id" variant="secondary" size="sm" :disabled="busy" :aria-label="`Đã thay linh kiện ${part.name}`" :data-testid="`warranty-replace-${part.id}`" @click="open(part)">Đã thay</FhButton>
        <FhButton v-else variant="ghost" size="sm" :disabled="busy" :aria-label="`Thu gọn hồ sơ thay ${part.name}`" data-testid="replace-close" @click="closeForm">Thu gọn</FhButton>
      </div>

      <form v-if="target?.id === part.id && !record" class="space-y-2" novalidate @submit.prevent="begin">
        <p class="text-xs text-ink-600">Đã điền sẵn theo linh kiện cũ, sửa lại nếu linh kiện mới khác.</p>
        <div class="space-y-1">
          <label :for="`replace-name-${part.id}`" class="text-xs font-medium text-ink-700">Tên linh kiện mới</label>
          <input :id="`replace-name-${part.id}`" :ref="(el) => { nameInput = el as HTMLInputElement | null }" v-model="name" maxlength="200" :class="inputClass" data-testid="replace-name" />
        </div>
        <div class="space-y-1">
          <label :for="`replace-brand-${part.id}`" class="text-xs font-medium text-ink-700">Hãng hoặc model (nếu có)</label>
          <input :id="`replace-brand-${part.id}`" v-model="brandModel" maxlength="200" :class="inputClass" />
        </div>
        <div v-if="paid && bought" class="space-y-1">
          <label :for="`replace-price-${part.id}`" class="text-xs font-medium text-ink-700">Giá linh kiện bạn đã mua (đ)</label>
          <input :id="`replace-price-${part.id}`" v-model="price" inputmode="numeric" maxlength="11" :class="inputClass" data-testid="replace-price" />
          <p class="text-xs text-ink-600">FixHome trả theo giá thật, cần ảnh hóa đơn ở bước sau.</p>
        </div>
        <div v-if="bought" class="space-y-1">
          <label :for="`replace-days-${part.id}`" class="text-xs font-medium text-ink-700">Bạn bảo hành linh kiện mới (ngày)</label>
          <input :id="`replace-days-${part.id}`" v-model="warrantyDays" inputmode="numeric" maxlength="4" placeholder="Ví dụ: 90 (0 nếu không bảo hành)" :class="inputClass" data-testid="replace-warranty-days" />
          <p class="text-xs text-ink-600">Bạn bảo hành riêng, FixHome ghi lại để theo dõi.</p>
        </div>
        <p v-if="beginBlocked" class="text-xs text-ink-600">{{ beginBlocked }}</p>
        <FhButton type="submit" variant="primary" size="sm" block :loading="busy" :disabled="busy || !!beginBlocked" data-testid="replace-begin">{{ busy ? 'Đang mở hồ sơ…' : 'Tiếp tục' }}</FhButton>
      </form>

      <div v-else-if="target?.id === part.id && record" class="space-y-3" data-testid="replace-record">
        <p class="text-xs text-ink-600" aria-live="polite">Linh kiện mới: <span class="font-semibold text-ink-900">{{ record.name }}</span>. {{ saving ? 'Đang lưu…' : 'Tự động lưu.' }}</p>
        <fieldset v-for="(step, index) in steps" :key="step.type" class="rounded-xl border border-ink-200 p-3 space-y-2" :disabled="busy" :data-testid="`replace-block-${step.type}`">
          <legend class="px-1 text-xs font-semibold text-ink-900">Bước {{ index + 1 }}. {{ step.title }}</legend>
          <p class="text-xs text-ink-600">{{ step.hint }}</p>

          <template v-if="step.type === 'part_old'">
            <label class="flex min-h-[44px] items-center gap-2 text-sm text-ink-900">
              <input v-model="noOldPart" type="checkbox" data-testid="replace-no-old" @change="toggleNoOldPart" /> Không có linh kiện cũ
            </label>
            <input v-if="noOldPart" v-model="noOldPartReason" maxlength="500" placeholder="Lý do không có linh kiện cũ" aria-label="Lý do không có linh kiện cũ" :class="inputClass" data-testid="replace-no-old-reason" @input="saveReason(TYPING_MS)" @blur="flush('old')" />
          </template>

          <div v-if="step.type !== 'part_old' || !noOldPart" class="flex flex-wrap items-center gap-2">
            <div v-for="(photo, photoIndex) in photosOf(step.type)" :key="photo.id" class="relative">
              <img :src="photo.mediaUrl" :alt="`${PHOTO_TITLE[step.type]} ${photoIndex + 1}`" class="w-16 h-16 object-cover rounded-xl border border-ink-200" />
              <button type="button" class="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-white border border-ink-300 flex items-center justify-center" :aria-label="`Xóa ${PHOTO_TITLE[step.type].toLowerCase()} ${photoIndex + 1}`" @click="removePhoto(photo.id)"><X :size="12" /></button>
            </div>
            <FhButton v-if="photosOf(step.type).length < MAX_PHOTOS" variant="secondary" size="sm" :disabled="busy" :aria-label="`Chụp ${PHOTO_TITLE[step.type].toLowerCase()}`" :data-testid="`replace-capture-${step.type}`" @click="camera = step.type">
              <Camera :size="16" aria-hidden="true" /> {{ photosOf(step.type).length ? 'Chụp thêm' : 'Chụp ảnh' }}
            </FhButton>
          </div>

          <div v-if="step.type === 'part_old' && !noOldPart" role="radiogroup" aria-label="Ai giữ linh kiện cũ?">
            <p class="text-xs font-medium text-ink-700">Ai giữ linh kiện cũ?</p>
            <label v-for="option in [{ value: 'customer_kept', label: 'Khách giữ' }, { value: 'technician_took', label: 'Kỹ thuật viên mang đi' }]" :key="option.value" class="flex min-h-[44px] items-center gap-2 text-sm text-ink-900">
              <input v-model="disposition" type="radio" :name="`replace-disposition-${part.id}`" :value="option.value" :data-testid="`replace-disposition-${option.value}`" @change="save('old', { oldPartDisposition: disposition, noOldPart: false })" /> {{ option.label }}
            </label>
          </div>
          <template v-if="step.type === 'part_new'">
            <label class="flex min-h-[44px] items-center gap-2 text-sm text-ink-900">
              <input v-model="noSerial" type="checkbox" data-testid="replace-no-serial" @change="toggleNoSerial" /> Linh kiện không có serial
            </label>
            <input v-if="!noSerial" v-model="serial" maxlength="120" autocapitalize="characters" placeholder="Số serial" aria-label="Số serial linh kiện mới" :class="inputClass" data-testid="replace-serial" @input="saveSerial(TYPING_MS)" @blur="flush('serial')" />
          </template>
          <input v-if="step.type === 'part_receipt'" v-model="receiptAmount" inputmode="numeric" maxlength="11" placeholder="Số tiền trên hóa đơn (đ)" aria-label="Số tiền trên hóa đơn" :class="inputClass" data-testid="replace-receipt-amount" @input="saveReceipt(TYPING_MS)" @blur="flush('receipt')" />
        </fieldset>

        <p v-if="missing.length" class="text-xs text-ink-600" data-testid="replace-missing">Còn thiếu: {{ missing.join(', ') }}.</p>
        <FhButton variant="primary" size="sm" block :loading="busy" :disabled="busy || missing.length > 0" data-testid="replace-finish" @click="finish">{{ busy ? 'Đang xử lý…' : 'Hoàn tất hồ sơ linh kiện mới' }}</FhButton>
        <div v-if="askingDiscard" class="flex items-center gap-2">
          <p class="flex-1 text-xs text-ink-900">Bỏ hồ sơ này và các ảnh đã chụp?</p>
          <FhButton variant="danger" size="sm" :disabled="busy" data-testid="replace-discard-confirm" @click="discard">Bỏ</FhButton>
          <FhButton variant="secondary" size="sm" @click="askingDiscard = false">Giữ lại</FhButton>
        </div>
        <FhButton v-else variant="ghost" size="sm" block :disabled="busy" data-testid="replace-discard" @click="askingDiscard = true">Bỏ bản ghi này</FhButton>
      </div>
    </div>
    <p v-if="error" role="alert" class="text-xs text-danger-700" data-testid="replace-error">{{ error }}</p>
    <FhButton v-if="reloadPending && !busy" variant="secondary" size="sm" data-testid="replace-reload" @click="run(reload, RELOAD_FAILED)">Tải lại yêu cầu</FhButton>
    <Teleport to="body">
      <CameraCapture v-if="camera" mode="product" :title="PHOTO_TITLE[camera]" @capture="onCapture" @close="camera = null" />
    </Teleport>
  </div>
</template>
