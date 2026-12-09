<script setup lang="ts">
// Admin grants a personal voucher to one customer or to a list of customers (PO 08/12/2026).
// Each granted voucher is single use; the list below shows who got it and whether it was used.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import FhButton from '../FhButton.vue';
import VoucherStatePanel from './VoucherStatePanel.vue';
import VoucherGrantList from './VoucherGrantList.vue';
import { adminUsersApi, type AdminUserRecord } from '../../api/admin-users.api';
import { vouchersApi } from '../../api/vouchers.api';
import { getHttpStatus } from '../../api/client';
import { userFacingError } from '../../utils/user-facing-error';
import type { VoucherOffer } from './voucher-model';

/** Same cap as the server: one grant request carries at most 50 customers. */
const MAX_SELECTED = 50;
const props = defineProps<{ campaigns: VoucherOffer[]; canManage: boolean }>();
const personalCampaigns = computed(() => props.campaigns.filter(c => c.kind === 'PERSONAL'));
const grantableCampaigns = computed(() => personalCampaigns.value.filter(c => c.campaignLifecycle !== 'ARCHIVED'));
const campaignId = ref('');
const search = ref('');
const customers = ref<AdminUserRecord[]>([]);
const selected = ref<AdminUserRecord[]>([]);
const searching = ref(false);
const searched = ref(false);
const page = ref(1);
const totalPages = ref(1);
const searchError = ref('');
const busy = ref(false);
const uncertain = ref(false);
const message = ref('');
const failed = ref(false);
const listVersion = ref(0);
// A retry after an unclear answer re-sends the same grant ID per customer, so nobody gets two.
const grantIds = new Map<string, string>();
let sequence = 0;
let session = 0;
const selectedCampaign = computed(() => personalCampaigns.value.find(c => c.id === campaignId.value));
const selectedIds = computed(() => new Set(selected.value.map(c => c.id)));
const canGrant = computed(() => props.canManage && selected.value.length > 0 && selectedCampaign.value?.status === 'ACTIVE' && !busy.value);
watch([campaignId, () => selected.value.length], () => { if (!uncertain.value) message.value = ''; }, { flush: 'sync' });
watch(campaignId, () => { if (!uncertain.value) grantIds.clear(); });
watch(search, () => { sequence++; customers.value = []; searched.value = false; searching.value = false; });
watch(() => props.canManage, allowed => { if (!allowed) { session++; sequence++; customers.value = []; selected.value = []; busy.value = false; message.value = ''; } });
onBeforeUnmount(() => { session++; sequence++; });

async function findCustomers(nextPage = 1) {
  if (!props.canManage || searching.value || uncertain.value || busy.value || !search.value.trim()) return;
  const request = ++sequence;
  searching.value = true;
  searchError.value = '';
  try {
    const result = await adminUsersApi.getUsers({ search: search.value.trim(), role: 'customer', status: 'active', page: nextPage, limit: 10 });
    if (request !== sequence) return;
    customers.value = result.data.filter(c => c.role === 'customer' && c.status === 'active' && c.isActive);
    page.value = nextPage;
    totalPages.value = result.meta.totalPages;
    searched.value = true;
  } catch (error) {
    if (request === sequence) searchError.value = userFacingError(error, 'Chưa tìm được khách hàng. Vui lòng thử lại.');
  } finally { if (request === sequence) searching.value = false; }
}
function toggle(customer: AdminUserRecord) {
  if (busy.value || uncertain.value) return;
  if (selectedIds.value.has(customer.id)) selected.value = selected.value.filter(c => c.id !== customer.id);
  else if (selected.value.length < MAX_SELECTED) selected.value = [...selected.value, customer];
}
function remove(id: string) {
  if (!busy.value && !uncertain.value) selected.value = selected.value.filter(c => c.id !== id);
}
async function grant() {
  if (!canGrant.value) return;
  const request = session;
  const chosen = selected.value;
  const grants = chosen.map(c => {
    let grantId = grantIds.get(c.id);
    if (!grantId) { grantId = crypto.randomUUID(); grantIds.set(c.id, grantId); }
    return { customerId: c.id, grantId };
  });
  busy.value = true;
  message.value = '';
  try {
    const result = await vouchersApi.grantMany(campaignId.value, grants);
    if (request !== session) return;
    uncertain.value = false;
    grantIds.clear();
    selected.value = [];
    failed.value = false;
    const name = (id: string) => chosen.find(c => c.id === id)?.fullName ?? 'Khách hàng';
    const held = result.skipped.filter(s => s.reason === 'ALREADY_GRANTED').map(s => name(s.customerId));
    const other = result.skipped.filter(s => s.reason === 'NOT_ELIGIBLE').map(s => name(s.customerId));
    message.value = [
      result.granted.length ? `Đã cấp voucher cá nhân cho ${result.granted.length} khách.` : 'Chưa cấp thêm voucher nào.',
      held.length ? `Bỏ qua ${held.join(', ')} vì đang có voucher này chưa dùng.` : '',
      other.length ? `Bỏ qua ${other.join(', ')} vì tài khoản không còn hoạt động.` : '',
    ].filter(Boolean).join(' ');
    listVersion.value++;
  } catch (error) {
    if (request !== session) return;
    const status = getHttpStatus(error);
    uncertain.value = status === undefined || status >= 500;
    failed.value = true;
    message.value = uncertain.value
      ? 'Chưa xác nhận được kết quả. Bấm thử lại để đối chiếu, khách không bị cấp trùng.'
      : userFacingError(error, 'Chưa cấp được voucher. Kiểm tra lại khách hàng và chiến dịch.');
  } finally { if (request === session) busy.value = false; }
}
</script>

<template>
  <div class="space-y-8">
    <VoucherStatePanel v-if="!canManage" state="denied" />
    <VoucherStatePanel v-else-if="!grantableCampaigns.length && !personalCampaigns.length" state="empty" title="Chưa có chiến dịch cá nhân" message="Tạo chiến dịch loại Ưu đãi cá nhân ở tab Chiến dịch ưu đãi trước khi cấp cho khách hàng." />
    <template v-else>
      <section class="max-w-3xl space-y-5" aria-labelledby="voucher-grant-heading">
        <div>
          <h2 id="voucher-grant-heading" class="text-lg font-semibold text-ink-900">Cấp voucher cá nhân</h2>
          <p class="mt-1 text-sm leading-6 text-ink-600">Chọn chiến dịch rồi chọn một hoặc nhiều khách. Mỗi voucher chỉ dùng được một lần, khách dùng xong thì voucher tự mất khỏi ví.</p>
        </div>
        <label for="voucher-grant-campaign" class="block text-sm font-medium text-ink-800">Chiến dịch cá nhân<select id="voucher-grant-campaign" v-model="campaignId" :disabled="busy || uncertain" class="grant-field"><option value="">Chọn chiến dịch</option><option v-for="campaign in grantableCampaigns" :key="campaign.id" :value="campaign.id" :disabled="campaign.status !== 'ACTIVE'">{{ campaign.title }} ({{ campaign.code }}){{ campaign.status === 'ACTIVE' ? '' : campaign.campaignLifecycle === 'DRAFT' ? ' · Chưa phát hành' : ' · Tạm dừng' }}</option></select></label>
        <form data-testid="voucher-customer-search" class="flex flex-col gap-3 sm:flex-row sm:items-end" @submit.prevent="findCustomers()">
          <label for="voucher-grant-search" class="block min-w-0 flex-1 text-sm font-medium text-ink-800">Tìm khách hàng<input id="voucher-grant-search" v-model="search" type="search" maxlength="200" :disabled="busy || uncertain" class="grant-field" placeholder="Tên, email hoặc số điện thoại" autocomplete="off" /></label>
          <FhButton type="submit" variant="secondary" size="md" :loading="searching" :disabled="busy || uncertain || !search.trim() || searching">Tìm khách hàng</FhButton>
        </form>
        <p v-if="searchError" role="alert" class="text-sm text-danger-800">{{ searchError }}</p>
        <p v-else-if="searched && !customers.length" role="status" class="text-sm text-ink-600">Không có khách hàng đang hoạt động phù hợp.</p>
        <ul v-if="customers.length" class="divide-y divide-ink-100 rounded-[var(--radius-md)] border border-ink-200 bg-white" aria-label="Kết quả tìm khách hàng">
          <li v-for="customer in customers" :key="customer.id">
            <button type="button" data-testid="voucher-grant-customer" :aria-pressed="selectedIds.has(customer.id)" :disabled="busy || uncertain || (!selectedIds.has(customer.id) && selected.length >= MAX_SELECTED)" class="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-ink-50 aria-pressed:bg-brand-50" @click="toggle(customer)">
              <span class="grant-check" :class="selectedIds.has(customer.id) ? 'border-brand-600 bg-brand-600 text-white' : 'border-ink-400 bg-white'" aria-hidden="true">{{ selectedIds.has(customer.id) ? '✓' : '' }}</span>
              <span class="min-w-0 flex-1"><span class="block text-sm font-semibold text-ink-900">{{ customer.fullName }}</span><span class="block text-xs text-ink-600 wrap-anywhere">{{ customer.email }}{{ customer.phoneNumber ? ` · ${customer.phoneNumber}` : '' }}</span></span>
            </button>
          </li>
        </ul>
        <div v-if="totalPages > 1 && customers.length" class="flex items-center justify-between gap-2"><FhButton variant="secondary" size="md" :disabled="page <= 1 || searching || busy || uncertain" @click="findCustomers(page - 1)">Trước</FhButton><span class="text-sm text-ink-600">{{ page }} / {{ totalPages }}</span><FhButton variant="secondary" size="md" :disabled="page >= totalPages || searching || busy || uncertain" @click="findCustomers(page + 1)">Sau</FhButton></div>
        <form data-testid="voucher-grant-form" class="space-y-3 border-t border-ink-200 pt-4" @submit.prevent="grant">
          <div v-if="selected.length" class="space-y-2">
            <p class="text-sm font-medium text-ink-800">Đã chọn {{ selected.length }} khách{{ selectedCampaign ? ` · ${selectedCampaign.title}` : '' }}</p>
            <ul class="flex flex-wrap gap-2" aria-label="Khách đã chọn">
              <li v-for="customer in selected" :key="customer.id" class="inline-flex max-w-full items-center gap-1 rounded-full border border-ink-200 bg-ink-50 py-1 pl-3 pr-1 text-sm text-ink-800">
                <span class="truncate">{{ customer.fullName }}</span>
                <button type="button" class="grid h-6 w-6 place-items-center rounded-full text-ink-500 hover:bg-ink-200 hover:text-ink-900" :disabled="busy || uncertain" :aria-label="`Bỏ chọn ${customer.fullName}`" @click="remove(customer.id)"><X :size="14" aria-hidden="true" /></button>
              </li>
            </ul>
          </div>
          <p v-else class="text-sm text-ink-600">Chưa chọn khách nào.</p>
          <p v-if="selected.length >= MAX_SELECTED" class="text-sm text-ink-600">Mỗi lần cấp tối đa {{ MAX_SELECTED }} khách.</p>
          <p v-if="message" :role="failed ? 'alert' : 'status'" class="text-sm leading-6" :class="failed ? 'text-danger-800' : 'text-success-800'">{{ message }}</p>
          <FhButton type="submit" size="md" :loading="busy" :disabled="!canGrant">{{ uncertain ? 'Thử lại cùng yêu cầu' : selected.length > 1 ? `Cấp cho ${selected.length} khách` : 'Cấp voucher cá nhân' }}</FhButton>
        </form>
      </section>
      <VoucherGrantList :campaigns="personalCampaigns" :can-manage="canManage" :version="listVersion" />
    </template>
  </div>
</template>

<style scoped>
.grant-field { display: block; width: 100%; min-width: 0; min-height: 44px; margin-top: 6px; border: 1px solid var(--color-ink-500); border-radius: var(--radius-sm); padding: 10px 12px; background: white; font-size: 16px; }
.grant-check { display: grid; place-items: center; flex: none; width: 20px; height: 20px; border-width: 1.5px; border-style: solid; border-radius: 4px; font-size: 12px; line-height: 1; }
:is(button, input, select):focus-visible { outline: 2px solid var(--color-brand-600); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { button { transition: none; } }
</style>
