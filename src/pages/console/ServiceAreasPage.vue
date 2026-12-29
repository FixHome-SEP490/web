<script setup lang="ts">
import { PRIMARY_PROVINCE_CODE } from '../../utils/default-map-center';
import { foldForSearch } from '../../utils/formatters';
import { ref, onMounted, computed, watch } from 'vue';
import { Plus, RotateCcw, X } from 'lucide-vue-next';
import { FhButton, FhStatusPill, FhConfirmDialog } from '../../components';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleMoreMenu from '../../components/console/ConsoleMoreMenu.vue';
import ConsolePagination from '../../components/console/ConsolePagination.vue';
import ConsoleMenuItem from '../../components/console/ConsoleMenuItem.vue';
import ConsoleSearch from '../../components/console/ConsoleSearch.vue';
import ConsoleTable, { type ConsoleColumn } from '../../components/console/ConsoleTable.vue';
import { consoleField, consoleLabel } from '../../components/console/console-ui';
import { userFacingError } from '../../utils/user-facing-error';
import { getHttpStatus } from '../../api/client';
import { serviceAreasApi, type ServiceArea } from '../../api/service-areas.api';
import { vietnamProvincesApi } from '../../api/vietnam-provinces.api';
import { slicePage } from '../../api/paging';
import { useQueryPage } from '../../composables/useQueryState';
import { useDialogFocus } from '../../composables/useDialogFocus';

interface ProvinceOption {
  code: string;
  name: string;
}

const DEFAULT_PROVINCES: ProvinceOption[] = [
  { code: '79', name: 'Thành phố Hồ Chí Minh' },
  { code: '01', name: 'Thành phố Hà Nội' },
  { code: '48', name: 'Thành phố Đà Nẵng' },
];

const loading = ref(true);
const loadError = ref(false);
const serviceAreas = ref<ServiceArea[]>([]);
const loadedProvinces = ref<ProvinceOption[]>([]);
const formError = ref('');
const actionError = ref('');
const saving = ref(false);

const columns: ConsoleColumn[] = [
  { key: 'districtName', label: 'Quận, huyện' },
  { key: 'province', label: 'Tỉnh, thành phố' },
  { key: 'districtCode', label: 'Mã', hideBelow: 'xl' },
  { key: 'status', label: 'Trạng thái' },
  { key: 'actions', label: '', align: 'right' },
];

// Filters
const selectedProvince = ref('ALL');
const searchQuery = ref('');

// Modals
const showModal = ref(false);
const areaDialog = ref<HTMLElement | null>(null);
const { onDialogKeydown: onAreaKeydown } = useDialogFocus(
  areaDialog,
  () => showModal.value,
  () => { showModal.value = false; },
);
const isEditing = ref(false);
const areaForm = ref<Partial<ServiceArea>>({
  provinceCode: PRIMARY_PROVINCE_CODE,
  provinceName: 'Thành phố Hồ Chí Minh',
  districtCode: '',
  districtName: '',
  isActive: true,
});

const showConfirmModal = ref(false);
const confirmTitle = ref('');
const confirmMessage = ref('');
const confirmAction = ref<(() => Promise<void>) | null>(null);

// FINAL F05: areas whose code is not mapped to the current administrative list: pausing them has no effect.
const unmapped = ref<ServiceArea[] | 'loading' | 'error' | 'hidden'>('loading');
let unmappedRun = 0;
const loadUnmapped = async () => {
  const own = ++unmappedRun;
  unmapped.value = 'loading';
  try {
    const rows = await serviceAreasApi.getUnmapped();
    if (own === unmappedRun) unmapped.value = rows;
  } catch (err) {
    if (own !== unmappedRun) return;
    unmapped.value = getHttpStatus(err) === 403 ? 'hidden' : 'error';
  }
};
const unmappedIds = computed(() => new Set(Array.isArray(unmapped.value) ? unmapped.value.map((area) => area.id) : []));

const loadAreas = async () => {
  void loadUnmapped();
  loading.value = true;
  loadError.value = false;
  try {
    serviceAreas.value = await serviceAreasApi.getServiceAreas();
  } catch {
    // Real data only (PO 07/10/2026): a failed load says so and offers a retry.
    serviceAreas.value = [];
    loadError.value = true;
  } finally {
    loading.value = false;
  }
};

const loadProvinces = async () => {
  try {
    const items = await vietnamProvincesApi.getProvinces(1);
    if (!Array.isArray(items) || items.length === 0) return;
    loadedProvinces.value = items
      .map((item) => ({
        code: String(item.code ?? '').trim().padStart(2, '0'),
        name: String(item.name ?? '').trim(),
      }))
      .filter((item) => item.code && item.name);
  } catch {
    // Fallback to DEFAULT_PROVINCES and existing service areas
  }
};

onMounted(() => {
  loadAreas();
  void loadProvinces();
});

// Tên tỉnh lấy theo khu vực đã có trước (để khu vực mới cùng tỉnh mang đúng một tên), rồi theo danh mục tỉnh, cuối cùng mới tới tên dự phòng.
const provinceOptions = computed<ProvinceOption[]>(() => {
  const byCode = new Map<string, ProvinceOption>();
  for (const area of serviceAreas.value) {
    const code = area.provinceCode?.trim();
    const name = area.provinceName?.trim();
    if (code && name && !byCode.has(code)) {
      byCode.set(code, { code, name });
    }
  }
  for (const item of [...loadedProvinces.value, ...DEFAULT_PROVINCES]) {
    if (!byCode.has(item.code)) {
      byCode.set(item.code, item);
    }
  }
  const currentCode = areaForm.value.provinceCode?.trim();
  const currentName = areaForm.value.provinceName?.trim();
  if (currentCode && currentName && !byCode.has(currentCode)) {
    byCode.set(currentCode, { code: currentCode, name: currentName });
  }
  return Array.from(byCode.values());
});

const filteredAreas = computed(() => {
  return serviceAreas.value.filter((area) => {
    const matchProvince =
      selectedProvince.value === 'ALL' ||
      area.provinceCode === selectedProvince.value;
    const matchSearch =
      !searchQuery.value ||
      [area.districtName, area.districtCode, area.provinceName].some((text) => foldForSearch(text).includes(foldForSearch(searchQuery.value.trim())));
    return matchProvince && matchSearch;
  // Ho Chi Minh City first: it is where FixHome mainly serves.
  }).sort((a, b) => Number(b.provinceCode === PRIMARY_PROVINCE_CODE) - Number(a.provinceCode === PRIMARY_PROVINCE_CODE));
});

// The endpoint returns every area (a short admin list), so it is paged here.
const PAGE_SIZE = 20;
const page = useQueryPage();
const areaPage = computed(() => slicePage(filteredAreas.value, page.value, PAGE_SIZE));
watch([selectedProvince, searchQuery], () => {
  page.value = 1;
});

const openAddArea = () => {
  isEditing.value = false;
  formError.value = '';
  areaForm.value = {
    provinceCode: PRIMARY_PROVINCE_CODE,
    provinceName: provinceOptions.value.find((prov) => prov.code === PRIMARY_PROVINCE_CODE)?.name ?? 'Thành phố Hồ Chí Minh',
    districtCode: '',
    districtName: '',
    isActive: true,
  };
  showModal.value = true;
};

const openEditArea = (area: ServiceArea) => {
  isEditing.value = true;
  formError.value = '';
  areaForm.value = { ...area };
  showModal.value = true;
};

const onProvinceChange = () => {
  const matched = provinceOptions.value.find((prov) => prov.code === areaForm.value.provinceCode);
  if (matched) {
    areaForm.value.provinceName = matched.name;
  }
};

const saveArea = async () => {
  if (!areaForm.value.provinceCode?.trim() || !areaForm.value.districtCode?.trim() || !areaForm.value.districtName?.trim()) {
    formError.value = 'Điền đủ tỉnh, mã và tên quận, huyện.';
    return;
  }
  if (saving.value) return;
  saving.value = true;
  formError.value = '';
  try {
    if (isEditing.value && areaForm.value.id) {
      // Chỉ gửi các trường sửa được; id, createdAt, updatedAt làm máy chủ từ chối cả yêu cầu.
      await serviceAreasApi.updateServiceArea(areaForm.value.id, {
        provinceCode: areaForm.value.provinceCode,
        provinceName: areaForm.value.provinceName,
        districtName: areaForm.value.districtName?.trim(),
      });
    } else {
      await serviceAreasApi.createServiceArea({
        provinceCode: areaForm.value.provinceCode!,
        provinceName: areaForm.value.provinceName || 'Thành phố Hồ Chí Minh',
        districtCode: areaForm.value.districtCode!,
        districtName: areaForm.value.districtName!,
        isActive: areaForm.value.isActive ?? true,
      });
    }
    showModal.value = false;
    await loadAreas();
  } catch (err) {
    formError.value = userFacingError(err, 'Chưa lưu được khu vực. Kiểm tra lại mã quận, huyện.');
  } finally {
    saving.value = false;
  }
};

const triggerToggle = (area: ServiceArea) => {
  confirmTitle.value = area.isActive ? 'Tạm dừng khu vực' : 'Mở lại khu vực';
  confirmMessage.value = `Bạn có chắc muốn ${area.isActive ? 'tạm dừng' : 'mở lại'} tiếp nhận đơn tại "${area.districtName}, ${area.provinceName}"?`
    + (area.isActive && unmappedIds.value.has(area.id) ? ' Lưu ý: mã khu vực này chưa ánh xạ với danh mục hành chính hiện hành, nên tạm dừng chưa có hiệu lực với đơn mới.' : '');
  confirmAction.value = async () => {
    try {
      await serviceAreasApi.toggleStatus(area.id, !area.isActive);
      await loadAreas();
    } catch (err) {
      actionError.value = userFacingError(err, 'Chưa đổi được trạng thái khu vực, vui lòng thử lại.');
    }
  };
  showConfirmModal.value = true;
};

const hasFilters = computed(() => Boolean(searchQuery.value.trim()) || selectedProvince.value !== 'ALL');
const resetFilters = () => {
  searchQuery.value = '';
  selectedProvince.value = 'ALL';
};

const handleConfirm = async () => {
  actionError.value = '';
  if (confirmAction.value) {
    await confirmAction.value();
  }
  showConfirmModal.value = false;
};
</script>

<template>
  <div class="space-y-5">
    <ConsolePageHeader
      class="animate-slide-up"
      title="Khu vực phục vụ"
      artwork-src="/images/ui/console-service-areas.png"
      :count="loading || loadError ? null : filteredAreas.length"
    >
      <template #actions>
        <FhButton variant="primary" size="sm" @click="openAddArea">
          <Plus :size="16" aria-hidden="true" /> Thêm khu vực
        </FhButton>
      </template>
    </ConsolePageHeader>

    <div class="animate-slide-up-delay-1 flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200 bg-white p-3 shadow-(--shadow-e1)">
      <ConsoleSearch v-model="searchQuery" placeholder="Tìm quận, huyện hoặc mã" label="Tìm khu vực" />
      <select v-model="selectedProvince" :class="consoleField" aria-label="Tỉnh, thành phố">
        <option value="ALL">Tất cả tỉnh, thành</option>
        <option v-for="prov in provinceOptions" :key="prov.code" :value="prov.code">{{ prov.name }}</option>
      </select>
      <button
        v-if="hasFilters"
        type="button"
        class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900"
        @click="resetFilters"
      >
        <RotateCcw :size="14" aria-hidden="true" />
        Đặt lại
      </button>
    </div>

    <Transition name="fh-fade-slide">
      <p v-if="actionError" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-4 py-2.5 text-sm text-danger-800" role="alert">{{ actionError }}</p>
    </Transition>

    <div class="animate-slide-up-delay-2 space-y-5">
      <section v-if="unmapped === 'loading' && !loading" class="rounded-[var(--radius-md)] border border-ink-200 bg-white px-4 py-3 text-sm text-ink-600" data-testid="unmapped-loading">Đang kiểm tra mã khu vực chưa ánh xạ…</section>
      <section v-else-if="unmapped === 'error'" class="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-800" role="alert" data-testid="unmapped-error">
        <span>Chưa kiểm tra được mã khu vực chưa ánh xạ.</span>
        <button type="button" class="min-h-11 cursor-pointer font-semibold text-brand-700 hover:underline" @click="loadUnmapped">Thử lại</button>
      </section>
      <section v-else-if="Array.isArray(unmapped) && unmapped.length" class="space-y-2 rounded-[var(--radius-md)] border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-900" role="status" data-testid="unmapped-list">
        <p class="font-semibold">{{ unmapped.length }} khu vực chưa ánh xạ với danh mục hành chính hiện hành</p>
        <p>Tạm dừng các khu vực này chưa có hiệu lực: đơn mới ở đó vẫn được nhận. Hãy sửa mã quận, huyện theo danh mục hiện hành trước khi tạm dừng.</p>
        <ul class="flex flex-wrap gap-x-4 gap-y-1">
          <li v-for="area in unmapped" :key="area.id"><span class="font-medium">{{ area.districtName }}, {{ area.provinceName }}</span> <span class="font-num text-warning-800">({{ area.provinceCode }}/{{ area.districtCode }})</span></li>
        </ul>
      </section>
      <ConsoleLoadError v-if="loadError" @retry="loadAreas" />
      <ConsoleTable
        v-else
        :columns="columns"
        :rows="areaPage.items"
        :loading="loading"
        empty-text="Không có khu vực nào phù hợp."
      >
        <template #cell-districtName="{ row }">
          <span class="font-medium text-ink-900">{{ row.districtName }}</span>
        </template>
        <template #cell-province="{ row }">
          <span class="whitespace-nowrap text-ink-700">{{ row.provinceName }}</span>
        </template>
        <template #cell-districtCode="{ row }">
          <span class="font-num text-ink-600">{{ row.districtCode }}</span>
          <span v-if="unmappedIds.has(row.id)" class="ml-1.5 rounded-full bg-warning-100 px-2 py-0.5 text-xs font-medium text-warning-800" data-testid="unmapped-tag">Chưa ánh xạ</span>
        </template>
        <template #cell-status="{ row }">
          <FhStatusPill
            :status="row.isActive ? 'COMPLETED' : 'CANCELLED'"
            :label="row.isActive ? 'Đang phục vụ' : unmappedIds.has(row.id) ? 'Tạm dừng (chưa hiệu lực)' : 'Tạm dừng'"
          />
        </template>
        <template #cell-actions="{ row }">
          <div class="flex items-center justify-end gap-2">
            <FhButton variant="secondary" size="sm" @click="openEditArea(row)">Sửa</FhButton>
            <ConsoleMoreMenu label="Thao tác khác với khu vực">
              <ConsoleMenuItem :danger="row.isActive" @click="triggerToggle(row)">
                {{ row.isActive ? 'Tạm dừng khu vực' : 'Mở lại khu vực' }}
              </ConsoleMenuItem>
            </ConsoleMoreMenu>
          </div>
        </template>
      </ConsoleTable>
      <ConsolePagination v-if="!loadError" v-model:page="page" :total="areaPage.total" :page-size="PAGE_SIZE" />
    </div>

    <!-- Add / edit dialog -->
    <Teleport to="body">
      <Transition name="fh-modal">
        <div
          v-if="showModal"
          ref="areaDialog"
          class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="area-form-title"
          @click.self="showModal = false"
          @keydown="onAreaKeydown"
        >
          <form class="fh-modal-panel flex w-full max-w-md flex-col overflow-hidden rounded-[var(--radius-lg)] border border-ink-200 bg-white shadow-(--shadow-e3)" @submit.prevent="saveArea">
            <div class="flex items-center justify-between border-b border-ink-200 bg-ink-25/60 px-6 py-4">
              <h3 id="area-form-title" class="text-base font-semibold text-ink-900">
                {{ isEditing ? 'Sửa khu vực' : 'Thêm khu vực' }}
              </h3>
              <button type="button" class="cursor-pointer rounded-[var(--radius-sm)] p-1.5 text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-900" aria-label="Đóng" @click="showModal = false">
                <X :size="18" aria-hidden="true" />
              </button>
            </div>

            <div class="space-y-4 px-6 py-5">
              <label :class="consoleLabel">
                Tỉnh, thành phố
                <select v-model="areaForm.provinceCode" data-autofocus :class="consoleField" @change="onProvinceChange">
                  <option v-for="prov in provinceOptions" :key="prov.code" :value="prov.code">{{ prov.name }}</option>
                </select>
              </label>
              <label :class="consoleLabel">
                Mã quận, huyện
                <input
                  v-model="areaForm.districtCode"
                  type="text"
                  :disabled="isEditing"
                  :class="consoleField"
                  class="font-num disabled:bg-ink-100"
                  placeholder="Ví dụ: 760"
                />
              </label>
              <label :class="consoleLabel">
                Tên quận, huyện
                <input
                  v-model="areaForm.districtName"
                  type="text"
                  :class="consoleField"
                  placeholder="Ví dụ: Quận 1"
                />
              </label>
              <Transition name="fh-fade-slide">
                <p v-if="formError" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700" role="alert">{{ formError }}</p>
              </Transition>
            </div>

            <div class="flex items-center justify-end gap-2 border-t border-ink-200 bg-ink-25/60 px-6 py-4">
              <FhButton variant="secondary" size="sm" @click="showModal = false">Huỷ</FhButton>
              <FhButton type="submit" variant="primary" size="sm" :loading="saving">Lưu khu vực</FhButton>
            </div>
          </form>
        </div>
      </Transition>
    </Teleport>

    <FhConfirmDialog
      :open="showConfirmModal"
      :title="confirmTitle"
      :consequence="confirmMessage"
      confirm-text="Xác nhận"
      cancel-text="Huỷ"
      @confirm="handleConfirm"
      @cancel="showConfirmModal = false"
    />
  </div>
</template>
