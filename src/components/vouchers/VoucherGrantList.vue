<script setup lang="ts">
// Vouchers Admin granted by hand: who got it, used or not, and delete one the customer has not used (PO 08/12/2026).
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Search, Trash2 } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import FhConfirmDialog from '../FhConfirmDialog.vue';
import FhPagination from '../FhPagination.vue';
import { vouchersApi, type VoucherGrant } from '../../api/vouchers.api';
import { userFacingError } from '../../utils/user-facing-error';
import { formatVoucherAmount, formatVoucherDate, type VoucherOffer } from './voucher-model';

const PAGE_SIZE = 20;
const props = defineProps<{ campaigns: VoucherOffer[]; canManage: boolean; version: number }>();
const search = ref('');
const appliedSearch = ref('');
const campaignId = ref('');
const status = ref<'' | 'UNUSED' | 'USED'>('');
const page = ref(1);
const rows = ref<VoucherGrant[]>([]);
const total = ref(0);
const loading = ref(false);
const loadError = ref('');
const toDelete = ref<VoucherGrant | null>(null);
const deleting = ref(false);
const notice = ref('');
const noticeError = ref(false);
let sequence = 0;
onBeforeUnmount(() => { sequence++; });
const filtered = computed(() => Boolean(appliedSearch.value || campaignId.value || status.value));

async function load() {
  if (!props.canManage) return;
  const request = ++sequence;
  loading.value = true;
  loadError.value = '';
  try {
    const result = await vouchersApi.grants({
      search: appliedSearch.value, campaignId: campaignId.value || undefined,
      status: status.value || undefined, page: page.value, limit: PAGE_SIZE,
    });
    if (request !== sequence) return;
    // A deletion emptied the last page: step back one page.
    if (!result.data.length && page.value > 1 && result.meta.total > 0) { page.value--; return void load(); }
    rows.value = result.data;
    total.value = result.meta.total;
  } catch (error) {
    if (request === sequence) loadError.value = userFacingError(error, 'Chưa tải được danh sách voucher đã cấp. Vui lòng thử lại.');
  } finally { if (request === sequence) loading.value = false; }
}
function applySearch() { appliedSearch.value = search.value.trim(); page.value = 1; void load(); }
watch([campaignId, status], () => { page.value = 1; void load(); });
watch(page, (next, previous) => { if (next !== previous) void load(); });
watch(() => props.version, () => { page.value = 1; void load(); });
watch(() => props.canManage, () => { void load(); }, { immediate: true });

function discountText(row: VoucherGrant) {
  const c = row.campaign;
  if (c.discount === 'PERCENT') return `Giảm ${c.value}%${c.capVnd ? `, tối đa ${formatVoucherAmount(c.capVnd)}` : ''}`;
  return `Giảm ${formatVoucherAmount(c.value)}`;
}
function stateText(row: VoucherGrant) {
  if (row.state === 'USED') return 'Đã dùng';
  if (row.holding) return 'Đang thanh toán';
  return row.state === 'EXPIRED' ? 'Hết hạn' : 'Chưa dùng';
}
function stateClass(row: VoucherGrant) {
  if (row.state === 'USED') return 'bg-ink-100 text-ink-700';
  if (row.holding) return 'bg-warning-50 text-warning-800';
  return row.state === 'EXPIRED' ? 'bg-ink-100 text-ink-500' : 'bg-success-50 text-success-800';
}
const canDelete = (row: VoucherGrant) => props.canManage && row.state !== 'USED' && !row.holding;
async function confirmDelete() {
  const row = toDelete.value;
  if (!row || deleting.value) return;
  deleting.value = true;
  try {
    await vouchersApi.revokeGrant(row.id);
    noticeError.value = false;
    notice.value = `Đã xoá voucher ${row.campaign.code} của ${row.customer.fullName}.`;
    toDelete.value = null;
    await load();
  } catch (error) {
    noticeError.value = true;
    notice.value = userFacingError(error, 'Chưa xoá được voucher. Vui lòng thử lại.');
    toDelete.value = null;
    await load();
  } finally { deleting.value = false; }
}
</script>

<template>
  <section class="space-y-4 border-t border-ink-200 pt-6" aria-labelledby="voucher-grant-list-heading" data-testid="voucher-grant-list">
    <div>
      <h2 id="voucher-grant-list-heading" class="text-lg font-semibold text-ink-900">Voucher đã cấp</h2>
      <p class="mt-1 text-sm leading-6 text-ink-600">Ai đã nhận voucher và đã dùng hay chưa. Voucher chưa dùng có thể xoá, khách sẽ không thấy nữa.</p>
    </div>
    <div class="grid gap-3 md:grid-cols-[minmax(0,1fr)_14rem_11rem]">
      <form class="relative" data-testid="voucher-grant-list-search" @submit.prevent="applySearch">
        <label for="voucher-grant-list-search" class="sr-only">Tìm theo tên, email hoặc số điện thoại</label>
        <Search :size="16" class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-400" aria-hidden="true" />
        <input id="voucher-grant-list-search" v-model="search" type="search" maxlength="200" autocomplete="off" placeholder="Tên, email hoặc số điện thoại" class="list-field pl-10" @search="applySearch" />
      </form>
      <label for="voucher-grant-list-campaign" class="sr-only">Lọc theo chiến dịch</label>
      <select id="voucher-grant-list-campaign" v-model="campaignId" class="list-field"><option value="">Tất cả chiến dịch</option><option v-for="campaign in campaigns" :key="campaign.id" :value="campaign.id">{{ campaign.title }} ({{ campaign.code }})</option></select>
      <label for="voucher-grant-list-status" class="sr-only">Lọc theo trạng thái</label>
      <select id="voucher-grant-list-status" v-model="status" class="list-field"><option value="">Tất cả trạng thái</option><option value="UNUSED">Chưa dùng</option><option value="USED">Đã dùng</option></select>
    </div>
    <p v-if="notice" :role="noticeError ? 'alert' : 'status'" class="text-sm" :class="noticeError ? 'text-danger-800' : 'text-success-800'">{{ notice }}</p>
    <div v-if="loadError" role="alert" class="flex flex-wrap items-center gap-3 text-sm text-danger-800"><span>{{ loadError }}</span><FhButton variant="secondary" size="sm" @click="load">Thử lại</FhButton></div>
    <p v-else-if="loading && !rows.length" role="status" class="text-sm text-ink-600">Đang tải danh sách…</p>
    <p v-else-if="!rows.length" role="status" class="text-sm text-ink-600">{{ filtered ? 'Không có voucher nào khớp bộ lọc.' : 'Chưa cấp voucher cá nhân cho ai.' }}</p>
    <ul v-else class="divide-y divide-ink-100 rounded-[var(--radius-md)] border border-ink-200 bg-white" :aria-busy="loading" aria-label="Voucher đã cấp">
      <li v-for="row in rows" :key="row.id" data-testid="voucher-grant-row" class="grid gap-2 px-4 py-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_8rem_8.5rem_3rem] md:items-center md:gap-4">
        <div class="min-w-0">
          <p class="text-sm font-semibold text-ink-900">{{ row.customer.fullName }}</p>
          <p class="text-xs text-ink-600 wrap-anywhere">{{ [row.customer.email, row.customer.phoneNumber].filter(Boolean).join(' · ') }}</p>
        </div>
        <div class="min-w-0">
          <p class="text-sm text-ink-900">{{ row.campaign.name }} <span class="text-ink-500">({{ row.campaign.code }})</span></p>
          <p class="text-xs text-ink-600">{{ discountText(row) }} · Hạn {{ formatVoucherDate(row.campaign.endsAt) }}</p>
        </div>
        <p class="text-xs text-ink-600 md:text-sm"><span class="md:sr-only">Ngày cấp </span>{{ formatVoucherDate(row.grantedAt) }}</p>
        <div><span class="inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium" :class="stateClass(row)">{{ stateText(row) }}</span><p v-if="row.usedAt" class="mt-0.5 text-xs text-ink-500">{{ formatVoucherDate(row.usedAt) }}</p></div>
        <div class="md:text-right">
          <button v-if="canDelete(row)" type="button" data-testid="voucher-grant-delete" class="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm text-danger-700 hover:bg-danger-50 md:w-9 md:justify-center md:px-0" :aria-label="`Xoá voucher ${row.campaign.code} của ${row.customer.fullName}`" @click="toDelete = row; notice = ''">
            <Trash2 :size="16" aria-hidden="true" /><span class="md:sr-only">Xoá</span>
          </button>
        </div>
      </li>
    </ul>
    <FhPagination v-model:page="page" :page-size="PAGE_SIZE" :total="total" :disabled="loading" />
    <FhConfirmDialog
      :open="Boolean(toDelete)"
      :loading="deleting"
      title="Xoá voucher đã cấp"
      :consequence="toDelete ? `Voucher ${toDelete.campaign.code} sẽ biến mất khỏi ví của ${toDelete.customer.fullName}, khách không dùng được nữa.` : ''"
      confirm-text="Xoá voucher"
      cancel-text="Quay lại"
      @confirm="confirmDelete"
      @cancel="toDelete = null"
    />
  </section>
</template>

<style scoped>
.list-field { display: block; width: 100%; min-width: 0; min-height: 44px; border: 1px solid var(--color-ink-300); border-radius: 0.75rem; padding: 10px 12px; background: white; font-size: 15px; color: var(--color-ink-900); }
.list-field.pl-10 { padding-left: 2.5rem; }
:is(button, input, select):focus-visible { outline: 2px solid var(--color-brand-600); outline-offset: 2px; }
</style>
