<script setup lang="ts">
import { foldForSearch } from '../../utils/formatters';
import { ref, onBeforeUnmount, onMounted, computed, watch } from 'vue';
import { Plus, RotateCcw, X } from 'lucide-vue-next';
import { FhButton, FhStatusPill, FhMoney, FhConfirmDialog } from '../../components';
import ConsolePageHeader from '../../components/console/ConsolePageHeader.vue';
import ConsoleLoadError from '../../components/console/ConsoleLoadError.vue';
import ConsoleMoreMenu from '../../components/console/ConsoleMoreMenu.vue';
import ConsolePagination from '../../components/console/ConsolePagination.vue';
import ConsoleMenuItem from '../../components/console/ConsoleMenuItem.vue';
import ConsoleSearch from '../../components/console/ConsoleSearch.vue';
import ConsoleTabs from '../../components/console/ConsoleTabs.vue';
import ConsoleTable, { type ConsoleColumn } from '../../components/console/ConsoleTable.vue';
import ServicePriceVariantsPanel from '../../components/console/ServicePriceVariantsPanel.vue';
import { CONSOLE_LOAD_ERROR, consoleField, consoleLabel, consoleTextarea } from '../../components/console/console-ui';
import {
  catalogApi,
  type ServiceCategory,
  type ServiceItem,
} from '../../api/catalog.api';
import { userFacingError } from '../../utils/user-facing-error';
import { slicePage } from '../../api/paging';
import { useQueryChoice, useQueryPage } from '../../composables/useQueryState';
import { useDialogFocus } from '../../composables/useDialogFocus';

const PAGE_SIZE = 20;
const activeTab = useQueryChoice<'categories' | 'services'>('tab', ['categories', 'services'], 'categories');
const page = useQueryPage();
const loading = ref(true);
const error = ref('');
const loadError = ref('');
const formError = ref('');
const saving = ref(false);
const successMessage = ref('');

const categoryColumns: ConsoleColumn[] = [
  { key: 'sortOrder', label: 'Thứ tự', width: '72px' },
  { key: 'name', label: 'Danh mục' },
  { key: 'status', label: 'Trạng thái' },
  { key: 'actions', label: '', align: 'right' },
];
const serviceColumns: ConsoleColumn[] = [
  { key: 'name', label: 'Dịch vụ' },
  { key: 'category', label: 'Danh mục', hideBelow: 'xl' },
  { key: 'priceRange', label: 'Giá công', align: 'right' },
  { key: 'duration', label: 'Thời lượng', hideBelow: 'xl' },
  { key: 'status', label: 'Trạng thái', hideBelow: 'lg' },
  { key: 'actions', label: '', align: 'right' },
];

const categories = ref<ServiceCategory[]>([]);
const services = ref<ServiceItem[]>([]);

// Filter & Search
const searchQuery = ref('');
/** 30/12/2026: what the price column says. A fixed price is one number; a priced range is a range; neither means the price comes after inspection. */
function priceCell(row: { pricingMode?: string | null; fixedPrice?: number | null; minPrice?: number | null; maxPrice?: number | null; basePrice?: number | null }): { kind: 'fixed' | 'range' | 'inspection'; amount?: number; min?: number; max?: number } {
  if (String(row.pricingMode ?? '').toLowerCase() === 'fixed_price' && Number(row.fixedPrice) > 0) return { kind: 'fixed', amount: Number(row.fixedPrice) };
  const min = Number(row.minPrice ?? row.basePrice ?? 0);
  const max = Number(row.maxPrice ?? row.basePrice ?? 0);
  if (min > 0 || max > 0) return { kind: 'range', min, max: Math.max(min, max) };
  return { kind: 'inspection' };
}
const selectedCategoryFilter = ref('ALL');

// Modals
const showCategoryModal = ref(false);
const showServiceModal = ref(false);
const categoryDialog = ref<HTMLElement | null>(null);
const serviceDialog = ref<HTMLElement | null>(null);
const { onDialogKeydown: onCategoryKeydown } = useDialogFocus(
  categoryDialog,
  () => showCategoryModal.value,
  () => { showCategoryModal.value = false; },
);
const { onDialogKeydown: onServiceKeydown } = useDialogFocus(
  serviceDialog,
  () => showServiceModal.value,
  () => { showServiceModal.value = false; },
);
const showConfirmModal = ref(false);
const confirmLoading = ref(false);
const confirmAction = ref<(() => Promise<void>) | null>(null);
const confirmTitle = ref('');
const confirmMessage = ref('');
const confirmSuccessMessage = ref('');

// Category Form
const categoryForm = ref<Partial<ServiceCategory>>({
  name: '',
  code: '',
  slug: '',
  iconKey: '',
  sortOrder: 0,
  description: '',
  isActive: true,
});
const isEditingCategory = ref(false);

// Service Form
const serviceForm = ref<Partial<ServiceItem>>({
  categoryId: '',
  name: '',
  code: '',
  basePrice: 150000,
  minPrice: 100000,
  maxPrice: 500000,
  pricingMode: 'inspection_required' as 'inspection_required' | 'fixed_price',
  unit: 'máy',
  fixedPrice: 150000,
  scopeDescription: '',
  estimatedMinutes: 60,
  description: '',
  isActive: true,
});
const isEditingService = ref(false);

// Services are paged, filtered and searched by the server; categories are a
// short list read whole and paged here.
const servicesTotal = ref(0);
const servicesLoading = ref(false);
let servicesRequest = 0;

async function fetchServices() {
  const id = ++servicesRequest;
  const search = searchQuery.value.trim();
  const result = await catalogApi.getAdminServices({
    page: activeTab.value === 'services' ? page.value : 1,
    limit: PAGE_SIZE,
    ...(selectedCategoryFilter.value !== 'ALL' ? { categoryId: selectedCategoryFilter.value } : {}),
    ...(search ? { search } : {}),
  });
  if (id !== servicesRequest) return;
  services.value = result.data;
  servicesTotal.value = result.meta.total;
}

const loadData = async () => {
  loading.value = true;
  loadError.value = '';
  try {
    const [cats] = await Promise.all([catalogApi.getAdminCategories(), fetchServices()]);
    categories.value = cats;
  } catch (reason) {
    loadError.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    loading.value = false;
  }
};

async function reloadServices() {
  servicesLoading.value = true;
  loadError.value = '';
  try {
    await fetchServices();
  } catch (reason) {
    loadError.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    servicesLoading.value = false;
  }
}

onMounted(() => {
  loadData();
});

watch(activeTab, (tab) => {
  if (page.value !== 1) page.value = 1;
  else if (tab === 'services') void reloadServices();
});
watch(
  () => page.value,
  () => {
    if (activeTab.value === 'services') void reloadServices();
  },
);
watch(selectedCategoryFilter, () => {
  if (page.value !== 1) page.value = 1;
  else void reloadServices();
});
let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(searchQuery, () => {
  if (activeTab.value === 'categories') {
    page.value = 1;
    return;
  }
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (page.value !== 1) page.value = 1;
    else void reloadServices();
  }, 350);
});
onBeforeUnmount(() => clearTimeout(searchTimer));

const tabs = computed(() => [
  { key: 'categories' as const, label: 'Danh mục', count: loading.value ? null : categories.value.length },
  { key: 'services' as const, label: 'Dịch vụ', count: loading.value ? null : servicesTotal.value },
]);

const filteredCategories = computed(() => {
  if (!searchQuery.value) return categories.value;
  const q = foldForSearch(searchQuery.value.trim());
  return categories.value.filter(
    (c) => foldForSearch(c.name).includes(q) || foldForSearch(c.code).includes(q),
  );
});
const categoryPage = computed(() => slicePage(filteredCategories.value, page.value, PAGE_SIZE));

// Category Actions
const openAddCategory = () => {
  isEditingCategory.value = false;
  categoryForm.value = {
    name: '',
    code: '',
    slug: '',
    iconKey: 'Wrench',
    sortOrder: categories.value.length + 1,
    description: '',
    isActive: true,
  };
  formError.value = '';
  showCategoryModal.value = true;
};

const openEditCategory = (cat: ServiceCategory) => {
  isEditingCategory.value = true;
  categoryForm.value = { ...cat };
  formError.value = '';
  showCategoryModal.value = true;
};

const saveCategory = async () => {
  if (!categoryForm.value.name?.trim() || !categoryForm.value.code?.trim()) {
    formError.value = 'Điền tên và mã danh mục.';
    return;
  }
  if (saving.value) return;
  saving.value = true;
  formError.value = '';
  successMessage.value = '';
  try {
    if (isEditingCategory.value && categoryForm.value.id) {
      await catalogApi.updateCategory(categoryForm.value.id, categoryForm.value);
    } else {
      await catalogApi.createCategory(categoryForm.value);
    }
    showCategoryModal.value = false;
    successMessage.value = 'Đã lưu danh mục.';
    await loadData();
  } catch (reason) {
    formError.value = userFacingError(reason, 'Chưa lưu được danh mục. Kiểm tra lại mã danh mục.');
  } finally {
    saving.value = false;
  }
};

const triggerToggleCategory = (cat: ServiceCategory) => {
  confirmTitle.value = cat.isActive ? 'Tạm dừng danh mục' : 'Kích hoạt danh mục';
  confirmMessage.value = `Bạn có chắc muốn ${cat.isActive ? 'tạm dừng' : 'kích hoạt'} danh mục "${cat.name}"?`;
  confirmSuccessMessage.value = `Đã ${cat.isActive ? 'tạm dừng' : 'kích hoạt'} danh mục.`;
  confirmAction.value = async () => {
    await catalogApi.toggleCategoryStatus(cat.id, !cat.isActive);
    await loadData();
  };
  showConfirmModal.value = true;
};

// Service Actions
const openAddService = () => {
  isEditingService.value = false;
  serviceForm.value = {
    categoryId: categories.value[0]?.id ?? '',
    name: '',
    code: '',
    slug: '',
    basePrice: 150000,
    minPrice: 100000,
    maxPrice: 500000,
    pricingMode: 'inspection_required',
    unit: 'máy',
    fixedPrice: 150000,
    scopeDescription: '',
    estimatedMinutes: 60,
    description: '',
    isActive: true,
  };
  formError.value = '';
  showServiceModal.value = true;
};

const openEditService = (svc: ServiceItem) => {
  isEditingService.value = true;
  // W-7: the API returns prices as decimal strings ("150000.00"); the PATCH must send numbers.
  // An empty price (fixedPrice null on an inspection service) is left out: the API rejects null.
  const money = (value: unknown) => (value === null || value === undefined || value === '' ? undefined : Number(value));
  serviceForm.value = {
    ...svc,
    basePrice: money(svc.basePrice) as number,
    minPrice: money(svc.minPrice) as number,
    maxPrice: money(svc.maxPrice) as number,
    fixedPrice: money(svc.fixedPrice) as number,
  };
  formError.value = '';
  showServiceModal.value = true;
};

const saveService = async () => {
  if (!serviceForm.value.name?.trim() || !serviceForm.value.code?.trim() || !serviceForm.value.categoryId) {
    formError.value = 'Chọn danh mục, điền tên và mã dịch vụ.';
    return;
  }
  if (saving.value) return;
  saving.value = true;
  formError.value = '';
  successMessage.value = '';
  try {
    if (isEditingService.value && serviceForm.value.id) {
      await catalogApi.updateService(serviceForm.value.id, serviceForm.value);
    } else {
      await catalogApi.createService(serviceForm.value);
    }
    showServiceModal.value = false;
    successMessage.value = 'Đã lưu dịch vụ.';
    await loadData();
  } catch (reason) {
    formError.value = userFacingError(reason, 'Chưa lưu được dịch vụ. Kiểm tra lại thông tin.');
  } finally {
    saving.value = false;
  }
};

const triggerToggleService = (svc: ServiceItem) => {
  confirmTitle.value = svc.isActive ? 'Tạm dừng dịch vụ' : 'Kích hoạt dịch vụ';
  confirmMessage.value = `Bạn có chắc muốn ${svc.isActive ? 'tạm dừng' : 'kích hoạt'} dịch vụ "${svc.name}"?`;
  confirmSuccessMessage.value = `Đã ${svc.isActive ? 'tạm dừng' : 'kích hoạt'} dịch vụ.`;
  confirmAction.value = async () => {
    await catalogApi.toggleServiceStatus(svc.id, !svc.isActive);
    await loadData();
  };
  showConfirmModal.value = true;
};

const hasFilters = computed(
  () => Boolean(searchQuery.value.trim()) || (activeTab.value === 'services' && selectedCategoryFilter.value !== 'ALL'),
);
const resetFilters = () => {
  searchQuery.value = '';
  selectedCategoryFilter.value = 'ALL';
};

const handleConfirm = async () => {
  if (!confirmAction.value || confirmLoading.value) return;
  confirmLoading.value = true;
  error.value = '';
  try {
    await confirmAction.value();
    successMessage.value = confirmSuccessMessage.value;
    showConfirmModal.value = false;
  } catch (reason) {
    error.value = userFacingError(reason, 'Chưa cập nhật được trạng thái, vui lòng thử lại.');
  } finally {
    confirmLoading.value = false;
  }
};
</script>

<template>
  <div class="space-y-5">
    <ConsolePageHeader
      class="animate-slide-up"
      title="Dịch vụ và bảng giá"
      artwork-src="/images/ui/console-catalog-services.png"
    >
      <template #actions>
        <FhButton v-if="activeTab === 'categories'" variant="primary" size="sm" @click="openAddCategory">
          <Plus :size="16" aria-hidden="true" /> Thêm danh mục
        </FhButton>
        <FhButton v-else variant="primary" size="sm" :disabled="!categories.length" @click="openAddService">
          <Plus :size="16" aria-hidden="true" /> Thêm dịch vụ
        </FhButton>
        <ConsoleMoreMenu>
          <ConsoleMenuItem :disabled="loading" @click="loadData">Làm mới</ConsoleMenuItem>
        </ConsoleMoreMenu>
      </template>
    </ConsolePageHeader>

    <ConsoleTabs v-model="activeTab" class="animate-slide-up-delay-1" :tabs="tabs" />

    <Transition name="fh-fade-slide">
      <p v-if="error" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-800" role="alert">{{ error }}</p>
    </Transition>
    <Transition name="fh-fade-slide">
      <p v-if="successMessage" class="rounded-[var(--radius-sm)] border border-success-200 bg-success-50 px-4 py-3 text-sm text-success-800" role="status">{{ successMessage }}</p>
    </Transition>

    <div class="animate-slide-up-delay-1 flex flex-wrap items-center gap-2.5 rounded-[var(--radius-md)] border border-ink-200 bg-white p-3 shadow-(--shadow-e1)">
      <ConsoleSearch v-model="searchQuery" placeholder="Tìm theo tên hoặc mã" label="Tìm trong danh mục" />
      <select v-if="activeTab === 'services'" v-model="selectedCategoryFilter" :class="consoleField" aria-label="Lọc theo danh mục">
        <option value="ALL">Tất cả danh mục</option>
        <option v-for="cat in categories" :key="cat.id" :value="cat.id">{{ cat.name }}</option>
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

    <div class="animate-slide-up-delay-2 space-y-5">
      <ConsoleLoadError v-if="loadError" :message="loadError" @retry="loadData" />

      <!-- Categories -->
      <ConsoleTable
        v-else-if="activeTab === 'categories'"
        :columns="categoryColumns"
        :rows="categoryPage.items"
        :loading="loading"
        :empty-text="searchQuery.trim() ? 'Không tìm thấy danh mục phù hợp.' : 'Chưa có danh mục.'"
      >
        <template #cell-sortOrder="{ row }">
          <span class="font-num text-ink-500">{{ row.sortOrder }}</span>
        </template>
        <template #cell-name="{ row }">
          <div class="font-medium text-ink-900">{{ row.name }}</div>
          <div class="line-clamp-1 max-w-96 text-xs text-ink-500" :title="row.description ?? undefined">{{ row.description }}</div>
        </template>
        <template #cell-status="{ row }">
          <FhStatusPill :status="row.isActive ? 'COMPLETED' : 'CANCELLED'" :label="row.isActive ? 'Hoạt động' : 'Tạm dừng'" />
        </template>
        <template #cell-actions="{ row }">
          <div class="flex items-center justify-end gap-2">
            <FhButton variant="secondary" size="sm" @click="openEditCategory(row)">Sửa</FhButton>
            <ConsoleMoreMenu label="Thao tác khác với danh mục">
              <ConsoleMenuItem :danger="row.isActive" @click="triggerToggleCategory(row)">
                {{ row.isActive ? 'Tạm dừng danh mục' : 'Kích hoạt danh mục' }}
              </ConsoleMenuItem>
            </ConsoleMoreMenu>
          </div>
        </template>
      </ConsoleTable>

      <!-- Services -->
      <ConsoleTable
        v-else
        :columns="serviceColumns"
        :rows="services"
        :loading="loading || servicesLoading"
        :empty-text="searchQuery.trim() ? 'Không tìm thấy dịch vụ phù hợp.' : 'Chưa có dịch vụ.'"
      >
        <template #cell-name="{ row }">
          <div class="font-medium text-ink-900">{{ row.name }}</div>
          <div class="line-clamp-1 max-w-80 text-xs text-ink-500" :title="row.description ?? undefined">{{ row.description }}</div>
        </template>
        <template #cell-category="{ row }">
          <span class="whitespace-nowrap text-ink-700">{{ row.category?.name || categories.find((c) => c.id === row.categoryId)?.name || '—' }}</span>
        </template>
        <template #cell-priceRange="{ row }">
          <span v-if="priceCell(row).kind === 'fixed'" class="whitespace-nowrap"><FhMoney :amount="priceCell(row).amount ?? 0" /></span>
          <span v-else-if="priceCell(row).kind === 'range'" class="whitespace-nowrap">
            <FhMoney :amount="priceCell(row).min ?? 0" />
            <span class="text-ink-400"> – </span>
            <FhMoney :amount="priceCell(row).max ?? 0" />
          </span>
          <span v-else class="whitespace-nowrap text-ink-500" data-testid="catalog-price-inspection">Báo giá sau khảo sát</span>
        </template>
        <template #cell-duration="{ row }">
          <span class="whitespace-nowrap font-num text-ink-600">~{{ row.estimatedMinutes }}&nbsp;phút</span>
        </template>
        <template #cell-status="{ row }">
          <FhStatusPill :status="row.isActive ? 'COMPLETED' : 'CANCELLED'" :label="row.isActive ? 'Hoạt động' : 'Tạm dừng'" />
        </template>
        <template #cell-actions="{ row }">
          <div class="flex items-center justify-end gap-2">
            <FhButton variant="secondary" size="sm" @click="openEditService(row)">Sửa</FhButton>
            <ConsoleMoreMenu label="Thao tác khác với dịch vụ">
              <ConsoleMenuItem :danger="row.isActive" @click="triggerToggleService(row)">
                {{ row.isActive ? 'Tạm dừng dịch vụ' : 'Kích hoạt dịch vụ' }}
              </ConsoleMenuItem>
            </ConsoleMoreMenu>
          </div>
        </template>
      </ConsoleTable>
      <ConsolePagination
        v-if="!loadError && activeTab === 'categories'"
        v-model:page="page"
        :total="categoryPage.total"
        :page-size="PAGE_SIZE"
      />
      <ConsolePagination
        v-else-if="!loadError"
        v-model:page="page"
        :total="servicesTotal"
        :page-size="PAGE_SIZE"
        :disabled="servicesLoading"
      />
    </div>

    <!-- Category dialog -->
    <Teleport to="body">
      <Transition name="fh-modal">
        <div
          v-if="showCategoryModal"
          ref="categoryDialog"
          class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="category-form-title"
          @click.self="showCategoryModal = false"
          @keydown="onCategoryKeydown"
        >
          <form class="fh-modal-panel flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-[var(--radius-lg)] border border-ink-200 bg-white shadow-(--shadow-e3)" @submit.prevent="saveCategory">
            <div class="flex items-center justify-between border-b border-ink-200 bg-ink-25/60 px-6 py-4">
              <h3 id="category-form-title" class="text-base font-semibold text-ink-900">
                {{ isEditingCategory ? 'Sửa danh mục' : 'Thêm danh mục' }}
              </h3>
              <button type="button" class="cursor-pointer rounded-[var(--radius-sm)] p-1.5 text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-900" aria-label="Đóng" @click="showCategoryModal = false">
                <X :size="18" aria-hidden="true" />
              </button>
            </div>

            <div class="flex-1 space-y-4 overflow-y-auto overscroll-contain px-6 py-5">
              <label :class="consoleLabel">
                Tên danh mục
                <input v-model="categoryForm.name" data-autofocus type="text" maxlength="200" :class="consoleField" placeholder="Ví dụ: Điện lạnh" />
              </label>
              <div class="grid grid-cols-2 gap-3">
                <label :class="consoleLabel">
                  Mã (in hoa, không dấu)
                  <input v-model="categoryForm.code" type="text" maxlength="200" :disabled="isEditingCategory" :class="consoleField" class="font-num disabled:bg-ink-100" placeholder="DIEN_LANH" />
                </label>
                <label :class="consoleLabel">
                  Đường dẫn
                  <input v-model="categoryForm.slug" type="text" :class="consoleField" placeholder="dien-lanh" />
                </label>
              </div>
              <div class="grid grid-cols-2 gap-3">
                <label :class="consoleLabel">
                  Biểu tượng
                  <input v-model="categoryForm.iconKey" type="text" :class="consoleField" placeholder="Snowflake" />
                </label>
                <label :class="consoleLabel">
                  Thứ tự hiển thị
                  <input v-model.number="categoryForm.sortOrder" type="number" :class="consoleField" class="font-num" />
                </label>
              </div>
              <label :class="consoleLabel">
                Mô tả ngắn
                <textarea v-model="categoryForm.description" rows="2" :class="consoleTextarea"></textarea>
              </label>
              <Transition name="fh-fade-slide">
                <p v-if="formError" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700" role="alert">{{ formError }}</p>
              </Transition>
            </div>

            <div class="flex items-center justify-end gap-2 border-t border-ink-200 bg-ink-25/60 px-6 py-4">
              <FhButton variant="secondary" size="sm" @click="showCategoryModal = false">Huỷ</FhButton>
              <FhButton type="submit" variant="primary" size="sm" :loading="saving">Lưu danh mục</FhButton>
            </div>
          </form>
        </div>
      </Transition>
    </Teleport>

    <!-- Service dialog -->
    <Teleport to="body">
      <Transition name="fh-modal">
        <div
          v-if="showServiceModal"
          ref="serviceDialog"
          class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="service-form-title"
          @click.self="showServiceModal = false"
          @keydown="onServiceKeydown"
        >
          <form class="fh-modal-panel flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-[var(--radius-lg)] border border-ink-200 bg-white shadow-(--shadow-e3)" @submit.prevent="saveService">
            <div class="flex items-center justify-between border-b border-ink-200 bg-ink-25/60 px-6 py-4">
              <h3 id="service-form-title" class="text-base font-semibold text-ink-900">
                {{ isEditingService ? 'Sửa dịch vụ' : 'Thêm dịch vụ' }}
              </h3>
              <button type="button" class="cursor-pointer rounded-[var(--radius-sm)] p-1.5 text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-900" aria-label="Đóng" @click="showServiceModal = false">
                <X :size="18" aria-hidden="true" />
              </button>
            </div>

            <div class="flex-1 space-y-4 overflow-y-auto overscroll-contain px-6 py-5">
              <label :class="consoleLabel">
                Danh mục
                <select v-model="serviceForm.categoryId" :class="consoleField">
                  <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.name }}</option>
                </select>
              </label>
              <label :class="consoleLabel">
                Tên dịch vụ
                <input v-model="serviceForm.name" data-autofocus type="text" maxlength="200" :class="consoleField" placeholder="Ví dụ: Vệ sinh máy lạnh treo tường" />
              </label>
              <div class="grid grid-cols-2 gap-3">
                <label :class="consoleLabel">
                  Mã (in hoa, không dấu)
                  <input v-model="serviceForm.code" type="text" maxlength="200" :disabled="isEditingService" :class="consoleField" class="font-num disabled:bg-ink-100" placeholder="VE_SINH_ML" />
                </label>
                <label :class="consoleLabel">
                  Đường dẫn
                  <input v-model="serviceForm.slug" type="text" :class="consoleField" placeholder="ve-sinh-may-lanh" />
                </label>
              </div>

              <label :class="consoleLabel">
                Cách tính giá
                <select v-model="serviceForm.pricingMode" :class="consoleField">
                  <option value="inspection_required">Khảo sát rồi báo giá tại chỗ</option>
                  <option value="fixed_price">Giá trọn gói</option>
                </select>
                <span class="text-xs font-normal text-ink-500">
                  {{ serviceForm.pricingMode === 'fixed_price' ? 'Khách thấy giá ngay khi đặt, thợ không lập báo giá.' : 'Thợ khảo sát rồi lập báo giá công và vật tư để khách duyệt.' }}
                </span>
              </label>

              <div v-if="serviceForm.pricingMode === 'fixed_price'" class="grid grid-cols-2 gap-3">
                <label :class="consoleLabel">
                  Giá trọn gói (₫)
                  <input v-model.number="serviceForm.fixedPrice" type="number" min="0" step="0.01" inputmode="decimal" :class="consoleField" class="font-num" placeholder="180000" />
                </label>
                <label :class="consoleLabel">
                  Đơn vị tính
                  <input v-model="serviceForm.unit" type="text" :class="consoleField" placeholder="chiếc, máy, bộ" />
                </label>
                <label :class="consoleLabel" class="col-span-2">
                  Phạm vi công việc
                  <textarea v-model="serviceForm.scopeDescription" rows="2" :class="consoleTextarea" placeholder="Ví dụ: vệ sinh lưới lọc, xịt rửa dàn lạnh, kiểm tra gas"></textarea>
                </label>
              </div>

              <div v-if="serviceForm.pricingMode === 'inspection_required'" class="grid grid-cols-3 gap-3">
                <label :class="consoleLabel">
                  Giá thấp nhất (₫)
                  <input v-model.number="serviceForm.minPrice" type="number" min="0" step="0.01" inputmode="decimal" :class="consoleField" class="font-num" />
                </label>
                <label :class="consoleLabel">
                  Giá cao nhất (₫)
                  <input v-model.number="serviceForm.maxPrice" type="number" min="0" step="0.01" inputmode="decimal" :class="consoleField" class="font-num" />
                </label>
                <label :class="consoleLabel">
                  Thời lượng (phút)
                  <input v-model.number="serviceForm.estimatedMinutes" type="number" min="1" step="1" inputmode="numeric" :class="consoleField" class="font-num" />
                </label>
              </div>

              <label :class="consoleLabel">
                Mô tả công việc
                <textarea v-model="serviceForm.description" rows="2" :class="consoleTextarea"></textarea>
              </label>
              <ServicePriceVariantsPanel v-if="isEditingService && serviceForm.id" :service-id="serviceForm.id" />
              <Transition name="fh-fade-slide">
                <p v-if="formError" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700" role="alert">{{ formError }}</p>
              </Transition>
            </div>

            <div class="flex items-center justify-end gap-2 border-t border-ink-200 bg-ink-25/60 px-6 py-4">
              <FhButton variant="secondary" size="sm" @click="showServiceModal = false">Huỷ</FhButton>
              <FhButton type="submit" variant="primary" size="sm" :loading="saving">Lưu dịch vụ</FhButton>
            </div>
          </form>
        </div>
      </Transition>
    </Teleport>

    <FhConfirmDialog
      :open="showConfirmModal"
      :title="confirmTitle"
      :consequence="confirmMessage"
      :loading="confirmLoading"
      confirm-text="Xác nhận"
      cancel-text="Huỷ"
      @confirm="handleConfirm"
      @cancel="showConfirmModal = false"
    />
  </div>
</template>
