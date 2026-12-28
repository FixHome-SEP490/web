<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ArrowRight, LayoutGrid, Search, X } from 'lucide-vue-next';
import { FhButton, FhEmptyState, FhMoney, FhPagination, FhSkeleton } from '../../components';
import { catalogApi, type ServiceCategory, type ServiceItem } from '../../api/catalog.api';
import { categoryIcon } from '../../components/booking/service-icons';
import { usePagedList } from '../../composables/usePagedList';
import { useQuerySearch, useQueryState } from '../../composables/useQueryState';
import { useReferenceData } from '../../composables/useCachedQuery';
import { queryKeys } from '../../lib/query-keys';
import { readPage } from '../../api/paging';
import { getPublicServicePricing, getServicePriceSummaryDisplay } from '../../utils/public-service-pricing';
import { useSmoothScroll } from '../../composables/useSmoothScroll';
import { getServiceArtworkUrl } from '../../utils/service-presentation';

const router = useRouter();
const selectedCategoryId = useQueryState('category', (raw) => raw?.trim() ?? '', (value) => value || undefined);
const { input: searchInput, search } = useQuerySearch('q');
const reference = useReferenceData();
const categories = ref<ServiceCategory[]>([]);
const categoriesLoading = ref(true);
const categoriesReady = ref(false);
const categoriesError = ref(false);
const resultsHeading = ref<HTMLElement | null>(null);
const focusResultsAfterPageChange = ref(false);
const searchInputRef = ref<HTMLInputElement | null>(null);
/** Three rows of three cards per page (PO 21/10/2026). */
const SERVICES_PAGE_SIZE = 9;
const suggestionsOpen = ref(false);
const activeSuggestionIndex = ref(-1);
const isComposing = ref(false);

type SearchSuggestion =
  | { key: string; kind: 'query'; label: string; detail: string; query: string }
  | { key: string; kind: 'category'; label: string; detail: string; categoryId: string }
  | { key: string; kind: 'service'; label: string; detail: string; service: ServiceItem };

const motionPreference = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;
const reduceMotion = ref(motionPreference?.matches ?? false);
if (!reduceMotion.value) useSmoothScroll();
const syncMotionPreference = (event: MediaQueryListEvent) => { reduceMotion.value = event.matches; };

// Temporary metadata path: GET /categories also returns nested services.
// Backend should add an opt-in lightweight category summary before public release.
async function loadCategories() {
  categoriesLoading.value = true;
  categoriesError.value = false;
  try {
    categories.value = await reference(
      queryKeys.reference.categories({ activeOnly: true }),
      () => catalogApi.getCategories(true),
    );
  } catch {
    categoriesError.value = true;
  } finally {
    categoriesReady.value = true;
    categoriesLoading.value = false;
  }
}

onMounted(() => {
  void loadCategories();
  motionPreference?.addEventListener('change', syncMotionPreference);
});

watch([categoriesReady, categories, categoriesError, selectedCategoryId], () => {
  if (!categoriesReady.value || categoriesError.value || !selectedCategoryId.value) return;
  if (!categories.value.some((category) => category.id === selectedCategoryId.value)) {
    selectedCategoryId.value = '';
  }
}, { immediate: true });

const {
  page,
  items,
  total,
  loading,
  refreshing,
  changingPage,
  error,
  load,
  prefetch,
} = usePagedList<ServiceItem>({
  key: () => queryKeys.reference.services({
    categoryId: selectedCategoryId.value || undefined,
    search: search.value || undefined,
  }),
  pageSize: SERVICES_PAGE_SIZE,
  enabled: () => !categoriesLoading.value,
  fetch: async (requestedPage, pageSize) => {
    const response = await catalogApi.getServices({
      page: requestedPage,
      limit: SERVICES_PAGE_SIZE,
      ...(selectedCategoryId.value ? { categoryId: selectedCategoryId.value } : {}),
      ...(search.value ? { search: search.value } : {}),
    });
    return readPage(response, { page: requestedPage, pageSize });
  },
});

const categoryNames = computed(() => new Map(categories.value.map((category) => [category.id, category.name])));
const spotlightCategories = computed(() => categories.value);
const showAllCategories = ref(false);
const additionalCategoryCount = computed(() => Math.max(0, categories.value.length - 7));
const categoryRows = computed(() => {
  const chips = [{ id: '', name: 'Tất cả', icon: LayoutGrid }, ...categories.value.map(category => ({
    id: category.id, name: category.name, icon: categoryIcon(category),
  }))];
  return [chips.slice(0, 8), ...(showAllCategories.value ? [chips.slice(8)] : [])].filter(row => row.length);
});
watch([categories, selectedCategoryId], ([available, selected]) => {
  if (selected && available.findIndex(category => category.id === selected) >= 7) showAllCategories.value = true;
}, { immediate: true });
const hasFilters = computed(() => Boolean(selectedCategoryId.value || search.value));
const busy = computed(() => categoriesLoading.value || loading.value || refreshing.value || changingPage.value);
const searchSuggestions = computed<SearchSuggestion[]>(() => {
  if (!suggestionsOpen.value) return [];

  const term = searchInput.value.trim().slice(0, 100);
  if (!term) {
    return spotlightCategories.value.map((category) => ({
      key: `category-${category.id}`,
      kind: 'category',
      label: category.name,
      detail: 'Danh mục dịch vụ',
      categoryId: category.id,
    }));
  }

  const foldedTerm = normalizeSuggestion(term);
  const categoryMatches = categories.value
    .filter((category) => normalizeSuggestion(category.name).includes(foldedTerm))
    .slice(0, 3)
    .map((category) => ({
      key: `category-${category.id}`,
      kind: 'category' as const,
      label: category.name,
      detail: 'Lọc theo danh mục',
      categoryId: category.id,
    }));
  const serviceMatches = !busy.value && !error.value && term === search.value
    ? items.value.slice(0, 3).map((service) => ({
      key: `service-${service.id}`,
      kind: 'service' as const,
      label: service.name,
      detail: categoryName(service) || 'Dịch vụ trong kết quả',
      service,
    }))
    : [];

  return [
    { key: 'query', kind: 'query' as const, label: `Tìm “${term}” trong dịch vụ`, detail: 'Tất cả dịch vụ', query: term },
    ...categoryMatches,
    ...serviceMatches,
  ].slice(0, 6);
});
const activeSuggestionId = computed(() => activeSuggestionIndex.value >= 0 && searchSuggestions.value[activeSuggestionIndex.value]
  ? `service-suggestion-${activeSuggestionIndex.value}`
  : undefined);
watch(searchInput, () => { activeSuggestionIndex.value = -1; });
const pageAnnouncement = computed(() => {
  if (loading.value || categoriesLoading.value) return 'Đang tải dịch vụ.';
  if (changingPage.value) return `Đang tải trang ${page.value}.`;
  if (total.value === 0) return 'Không có kết quả dịch vụ.';
  const first = (page.value - 1) * SERVICES_PAGE_SIZE + 1;
  const last = Math.min(page.value * SERVICES_PAGE_SIZE, total.value);
  return `Đang hiển thị ${first} đến ${last} trong ${total.value} dịch vụ.`;
});

function selectCategory(id: string) {
  replaceFilters(id, searchInput.value);
}

function clearSearch() {
  searchInput.value = '';
  search.value = '';
  suggestionsOpen.value = true;
  activeSuggestionIndex.value = -1;
  focusSearch();
}

function clearFilters() {
  searchInput.value = '';
  suggestionsOpen.value = false;
  replaceFilters('', '');
}

function replaceFilters(categoryId: string, query: string) {
  const trimmedQuery = query.trim().slice(0, 100);
  void router.replace({
    path: '/services',
    query: {
      ...(categoryId ? { category: categoryId } : {}),
      ...(trimmedQuery ? { q: trimmedQuery } : {}),
    },
  });
}

function normalizeSuggestion(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLocaleLowerCase('vi-VN');
}

function openSuggestions() {
  suggestionsOpen.value = true;
  activeSuggestionIndex.value = -1;
}

function handleSearchInput(event: Event) {
  if ((event as InputEvent).isComposing || isComposing.value) return;
  openSuggestions();
}

function closeSuggestions() {
  suggestionsOpen.value = false;
  activeSuggestionIndex.value = -1;
}

function focusSearch() {
  void nextTick(() => searchInputRef.value?.focus({ preventScroll: true }));
}

function chooseSuggestion(index: number) {
  const suggestion = searchSuggestions.value[index];
  if (!suggestion) return;

  closeSuggestions();
  if (suggestion.kind === 'query') {
    search.value = suggestion.query;
    focusSearch();
  } else if (suggestion.kind === 'category') {
    replaceFilters(suggestion.categoryId, searchInput.value);
    focusSearch();
  } else {
    void router.push(detailTarget(suggestion.service));
  }
}

function handleSearchKeydown(event: KeyboardEvent) {
  if (event.isComposing || isComposing.value) return;

  if (event.key === 'Escape') {
    if (suggestionsOpen.value) event.preventDefault();
    closeSuggestions();
    return;
  }
  if (event.key === 'Tab') {
    closeSuggestions();
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (!searchSuggestions.value.length) {
      suggestionsOpen.value = true;
      return;
    }
    event.preventDefault();
    suggestionsOpen.value = true;
    const direction = event.key === 'ArrowDown' ? 1 : -1;
    const start = activeSuggestionIndex.value < 0
      ? (direction > 0 ? -1 : 0)
      : activeSuggestionIndex.value;
    activeSuggestionIndex.value = (start + direction + searchSuggestions.value.length) % searchSuggestions.value.length;
    return;
  }
  if (event.key === 'Enter') {
    if (activeSuggestionIndex.value >= 0) {
      event.preventDefault();
      chooseSuggestion(activeSuggestionIndex.value);
    } else if (searchInput.value.trim()) {
      event.preventDefault();
      search.value = searchInput.value.trim().slice(0, 100);
      closeSuggestions();
    }
  }
}

function finishComposition(event: CompositionEvent) {
  isComposing.value = false;
  searchInput.value = (event.target as HTMLInputElement).value;
  openSuggestions();
}

function detailTarget(service: ServiceItem) {
  return { name: 'service-detail', params: { slug: service.slug || service.id } };
}

function bookService(service: ServiceItem) {
  if (!service.isActive) return;
  void router.push({ path: '/app/bookings/new', query: { serviceId: service.id } });
}

function categoryName(service: ServiceItem): string {
  return service.category?.name ?? categoryNames.value.get(service.categoryId) ?? '';
}

function pricing(service: ServiceItem) {
  return getPublicServicePricing(service);
}

function fixedAmount(service: ServiceItem): number {
  const result = pricing(service);
  return result.kind === 'fixed' ? result.amount : 0;
}

function referenceRange(service: ServiceItem) {
  const result = pricing(service);
  return result.kind === 'inspection' ? result.referenceRange : undefined;
}

function setPage(nextPage: number) {
  focusResultsAfterPageChange.value = true;
  page.value = nextPage;
}

watch(page, async () => {
  if (!focusResultsAfterPageChange.value) return;
  focusResultsAfterPageChange.value = false;
  await nextTick();
  resultsHeading.value?.focus({ preventScroll: true });
});

onBeforeUnmount(() => {
  focusResultsAfterPageChange.value = false;
  motionPreference?.removeEventListener('change', syncMotionPreference);
});
</script>

<template>
  <div class="public-services fh-public">
    <section class="services-hero" aria-labelledby="services-title">
      <div class="services-hero__inner">
        <div class="services-hero__copy">
          <p class="services-eyebrow">DỊCH VỤ FIXHOME</p>
          <h1 id="services-title">Tìm đúng dịch vụ sửa chữa.</h1>
          <p class="services-hero__lead">
            Tra cứu dịch vụ và mức giá trước khi đặt lịch.
          </p>
        </div>
        <div class="services-hero__illustration" aria-hidden="true">
          <img
            :src="'/images/dashboard-hero.png'"
            alt=""
            loading="lazy"
            class="services-hero__img"
          />
        </div>
      </div>

      <div
        class="services-search-stage"
        :class="{
          'services-search-stage--active': suggestionsOpen,
          'search-spotlight--reduced-motion': reduceMotion,
        }"
        data-testid="search-spotlight"
      >
        <div class="services-search-panel">
          <label for="service-search">Tìm kiếm dịch vụ</label>
          <div class="services-search-field">
            <Search :size="21" :stroke-width="1.8" aria-hidden="true" />
            <input
              id="service-search"
              ref="searchInputRef"
              v-model="searchInput"
              type="search"
              role="combobox"
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-controls="service-suggestions"
              :aria-expanded="suggestionsOpen"
              :aria-activedescendant="activeSuggestionId"
              maxlength="100"
              autocomplete="off"
              placeholder="Ví dụ: vệ sinh máy lạnh, rò rỉ nước"
              @focus="openSuggestions"
              @input="handleSearchInput"
              @blur="closeSuggestions"
              @keydown="handleSearchKeydown"
              @compositionstart="isComposing = true"
              @compositionend="finishComposition"
            />
            <button
              v-if="searchInput"
              type="button"
              class="search-clear"
              aria-label="Xóa nội dung tìm kiếm"
              @mousedown.prevent
              @click="clearSearch"
            >
              <X :size="18" aria-hidden="true" />
            </button>
          </div>
          <p>Tìm theo tên dịch vụ hoặc danh mục.</p>

          <Transition name="search-suggestions">
            <div
              v-if="suggestionsOpen && searchSuggestions.length"
              id="service-suggestions"
              class="search-suggestions"
              role="listbox"
              aria-label="Gợi ý tìm dịch vụ"
              data-testid="service-suggestions"
            >
              <button
                v-for="(suggestion, index) in searchSuggestions"
                :id="`service-suggestion-${index}`"
                :key="suggestion.key"
                type="button"
                class="search-suggestion"
                role="option"
                :aria-selected="activeSuggestionIndex === index"
                @mousedown.prevent
                @click="chooseSuggestion(index)"
              >
                <span class="search-suggestion__copy">
                  <strong>{{ suggestion.label }}</strong>
                  <small>{{ suggestion.detail }}</small>
                </span>
                <ArrowRight :size="16" aria-hidden="true" />
              </button>
            </div>
          </Transition>
          <p v-if="suggestionsOpen && categoriesLoading" class="search-suggestion-status" role="status">
            Đang tải danh mục…
          </p>
        </div>
      </div>

      <div
        class="category-cloud"
        role="group"
        aria-label="Danh mục dịch vụ"
        data-testid="spotlight-categories"
      >
        <div v-for="(row, rowIndex) in categoryRows" :id="rowIndex === 1 ? 'additional-service-categories' : undefined" :key="rowIndex" class="category-row">
          <button v-for="category in row" :key="category.id" type="button" class="category-suggestion" :title="category.name"
            :class="{ 'category-suggestion--selected': selectedCategoryId === category.id }"
            :aria-pressed="selectedCategoryId === category.id"
            :data-testid="`category-${category.id || 'all'}`"
            @click="selectCategory(category.id)">
            <component :is="category.icon" :size="14" :stroke-width="1.8" aria-hidden="true" />
            <span>{{ category.name }}</span>
          </button>
        </div>
      </div>

      <button
        v-if="additionalCategoryCount > 0"
        type="button"
        class="category-more-toggle"
        :aria-expanded="showAllCategories"
        aria-controls="additional-service-categories"
        data-testid="category-more-toggle"
        @click="showAllCategories = !showAllCategories"
      >
        {{ showAllCategories ? 'Thu gọn danh mục' : `Xem thêm ${additionalCategoryCount} danh mục` }}
      </button>

      <div v-if="categoriesError" class="category-error" role="status">
        <p>Danh mục chưa tải được. Bạn vẫn có thể tìm trong toàn bộ dịch vụ.</p>
        <button type="button" @click="loadCategories">Thử tải lại</button>
      </div>
    </section>

    <section class="services-results" aria-labelledby="results-heading" :aria-busy="busy">
      <p class="sr-only" role="status" aria-live="polite">{{ pageAnnouncement }}</p>
      <div class="results-heading-row">
        <div>
          <p class="section-kicker">Danh mục FixHome</p>
          <h2 id="results-heading" ref="resultsHeading" tabindex="-1">Dịch vụ sửa chữa</h2>
          <p class="results-description">
            {{ hasFilters ? 'Kết quả theo bộ lọc đã chọn.' : 'Chọn dịch vụ để xem phạm vi và đặt lịch.' }}
          </p>
        </div>
        <div class="results-count" aria-live="polite">
          <strong>{{ new Intl.NumberFormat('vi-VN').format(total) }}</strong>
          <span>dịch vụ</span>
        </div>
      </div>

      <div v-if="loading || categoriesLoading" class="service-grid service-grid--loading" aria-label="Đang tải dịch vụ">
        <article v-for="index in SERVICES_PAGE_SIZE" :key="index" class="service-card service-card--skeleton" aria-hidden="true">
          <div class="service-card__skeleton-art">
            <FhSkeleton width="96px" height="96px" rounded="lg" />
          </div>
          <div class="service-card__body">
            <div class="space-y-2">
              <FhSkeleton width="42%" height="13px" />
              <FhSkeleton width="84%" height="22px" />
              <FhSkeleton width="64%" height="16px" />
            </div>
            <div class="skeleton-bottomline">
              <FhSkeleton width="76px" height="20px" />
              <FhSkeleton width="108px" height="40px" rounded="md" />
            </div>
          </div>
        </article>
      </div>

      <FhEmptyState
        v-else-if="error"
        title="Không thể tải danh sách dịch vụ"
        description="Vui lòng kiểm tra kết nối rồi thử lại."
        action-text="Thử lại"
        @action="load"
      />

      <FhEmptyState
        v-else-if="total === 0"
        :title="hasFilters ? 'Chưa tìm thấy dịch vụ phù hợp' : 'Chưa có dịch vụ nào'"
        :description="hasFilters ? 'Thử từ khóa khác hoặc xóa bộ lọc để xem thêm dịch vụ.' : 'Danh mục dịch vụ đang được cập nhật.'"
        :icon="Search"
      >
        <template v-if="hasFilters" #extra>
          <button type="button" class="clear-filters" @click="clearFilters">Xóa bộ lọc</button>
        </template>
      </FhEmptyState>

      <template v-else>
        <div class="service-grid" role="list" aria-label="Danh sách dịch vụ" :class="{ 'service-grid--busy': changingPage || refreshing }">
          <article
            v-for="(service, index) in items"
            :key="service.id"
            class="service-card"
            role="listitem"
            :style="{ animationDelay: `${Math.min(index, 7) * 24}ms` }"
          >
            <div class="service-mark" aria-hidden="true">
              <img
                :src="getServiceArtworkUrl(service)"
                alt=""
                loading="lazy"
                class="service-mark__img"
                aria-hidden="true"
              />
            </div>

            <div class="service-card__body">
              <div class="service-card__head">
                <span v-if="categoryName(service)" class="service-category">{{ categoryName(service) }}</span>
                <h3 class="service-card__title">
                  <RouterLink :to="detailTarget(service)">{{ service.name }}</RouterLink>
                </h3>
              </div>

              <div class="service-price">
                <template v-if="getServicePriceSummaryDisplay(service)">
                  <strong>{{ getServicePriceSummaryDisplay(service)!.label }}</strong>
                  <span v-if="getServicePriceSummaryDisplay(service)!.caption" class="service-price__range">{{ getServicePriceSummaryDisplay(service)!.caption }}</span>
                </template>
                <template v-else-if="pricing(service).kind === 'fixed'">
                  <span class="service-price__label">Giá niêm yết</span>
                  <strong><FhMoney :amount="fixedAmount(service)" /> <small v-if="service.unit">/ {{ service.unit }}</small></strong>
                </template>
                <template v-else-if="pricing(service).kind === 'inspection'">
                  <span class="service-price__label">Giá được báo sau khi kiểm tra</span>
                  <strong>Báo giá sau khảo sát</strong>
                  <span v-if="referenceRange(service)" class="service-price__range">
                    Khoảng tham khảo:
                    <FhMoney :amount="referenceRange(service)!.min" /> –
                    <FhMoney :amount="referenceRange(service)!.max" />
                  </span>
                </template>
                <template v-else>
                  <span class="service-price__label">Giá dịch vụ</span>
                  <strong class="service-price__unknown">Thông tin giá đang được cập nhật</strong>
                </template>
              </div>

              <div class="service-card__actions">
                <RouterLink class="service-details-link" :to="detailTarget(service)">
                  Chi tiết <ArrowRight :size="15" aria-hidden="true" />
                </RouterLink>
                <FhButton
                  variant="primary"
                  size="md"
                  :disabled="!service.isActive"
                  :data-testid="`service-booking-${service.id}`"
                  @click="bookService(service)"
                >
                  Chọn dịch vụ
                </FhButton>
              </div>
            </div>
          </article>
        </div>

        <div class="service-pagination__viewport">
          <FhPagination
            class="service-pagination"
            :page="page"
            :page-size="SERVICES_PAGE_SIZE"
            :total="total"
            :disabled="changingPage"
            @update:page="setPage"
            @prefetch="prefetch"
          />
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.public-services {
  --service-ease: cubic-bezier(0.22, 1, 0.36, 1);
  width: min(100% - 48px, 1240px);
  margin: 0 auto;
  padding: 42px 0 96px;
  color: var(--color-ink-900);
}

.services-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 13px;
  padding: 22px 0 46px;
  text-align: center;
}

.services-hero__inner {
  display: flex;
  align-items: center;
  justify-content: center;
  width: min(100%, 860px);
}

.services-hero__illustration {
  display: none;
}

/* The empty left column mirrors the picture, so the title stays on the axis of the search box. */
@media (min-width: 900px) {
  .services-hero__inner {
    display: grid;
    grid-template-columns: 140px minmax(0, max-content) 140px;
    column-gap: 12px;
    width: 100%;
  }
  .services-hero__inner > .services-hero__copy { grid-column: 2; width: auto; }
  .services-hero__illustration {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .services-hero__img {
    width: 140px;
    height: 140px;
    object-fit: contain;
    filter: drop-shadow(0 8px 16px rgba(0, 0, 0, 0.08));
    pointer-events: none;
  }
}

.services-hero__copy { width: min(100%, 800px); }
.services-eyebrow {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-brand-700);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.01em;
  margin: 0 0 14px;
}
.services-hero h1 {
  max-width: 780px;
  margin: 0 auto;
  font-size: clamp(36px, 4.25vw, 56px);
  line-height: 1.12;
  letter-spacing: -0.04em;
  font-weight: 700;
  text-wrap: balance;
}
.services-hero__lead {
  max-width: 54ch;
  margin: 13px auto 0;
  color: var(--color-ink-600);
  font-size: 15px;
  line-height: 1.6;
  text-wrap: pretty;
}

.services-search-stage {
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  width: min(100%, 1240px);
  align-items: center;
  column-gap: 12px;
  row-gap: 20px;
  margin: 1px auto 0;
}
.services-search-stage--active { z-index: 4; }

.category-cloud { width: 100%; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.category-row { display: grid; grid-template-columns: repeat(var(--category-count), minmax(0, 1fr)); gap: 8px; width: calc(var(--category-count) * 12.5%); max-width: 100%; }
.category-row .category-suggestion { width: 100%; justify-content: center; padding-inline: 8px; }
.category-suggestion {
  position: relative;
  z-index: 1;
  display: inline-flex;
  min-height: 44px;
  width: fit-content;
  max-width: 100%;
  min-width: 0;
  align-items: center;
  gap: 8px;
  overflow: visible;
  padding: 0 12px;
  border: 1px solid #E1E9F5;
  border-radius: 999px;
  background: #ffffff;
  box-shadow: 0 8px 24px rgb(22 63 132 / 7%);
  color: var(--color-ink-700);
  font: inherit;
  font-size: 12px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 220ms var(--service-ease), background-color 220ms var(--service-ease), color 220ms var(--service-ease), box-shadow 220ms var(--service-ease);
}
.category-suggestion > * { position: relative; z-index: 1; }
.category-suggestion svg { flex: 0 0 auto; color: var(--color-brand-700); }
.category-suggestion span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.category-suggestion:hover {
  border-color: var(--color-brand-300);
  background: var(--color-brand-50);
  color: var(--color-brand-800);
}
.category-suggestion--selected {
  border-color: var(--color-brand-600);
  background: var(--color-brand-50);
  color: var(--color-brand-800);
  box-shadow: 0 0 0 1px rgb(39 99 204 / 12%), 0 8px 24px rgb(22 63 132 / 9%);
}
.services-search-panel {
  position: relative;
  z-index: 2;
  width: min(100%, 760px);
  padding: 0;
}
.services-search-panel label {
  display: block;
  margin: 0 0 10px 2px;
  color: var(--color-ink-700);
  font-size: 13px;
  font-weight: 600;
}
.services-search-field {
  display: flex;
  min-height: 70px;
  align-items: center;
  gap: 14px;
  padding: 0 20px;
  border: 1px solid var(--color-brand-200);
  border-radius: 20px;
  background: #ffffff;
  color: var(--color-brand-700);
  box-shadow: 0 16px 48px rgb(37 99 235 / 9%), 0 2px 6px rgb(27 54 96 / 4%);
  transition: transform 240ms var(--service-ease), border-color 220ms var(--service-ease), box-shadow 240ms var(--service-ease);
}
.services-search-field:focus-within {
  border-color: var(--color-brand-600);
  box-shadow: 0 0 0 4px var(--color-brand-100), 0 20px 56px rgb(37 99 235 / 15%);
  transform: scale(1.012);
}
.services-search-field input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-ink-900);
  font: inherit;
  font-size: 17px;
}
.services-search-field input::placeholder { color: var(--color-ink-600); opacity: 1; }
.services-search-field input:focus-visible { outline: 0; }
.services-search-panel > p {
  margin: 10px 2px 0;
  color: var(--color-ink-600);
  font-size: 12px;
  line-height: 1.5;
}
.search-suggestions {
  position: absolute;
  z-index: 5;
  top: calc(100% + 9px);
  right: 0;
  left: 0;
  max-height: min(286px, 42vh);
  overflow-y: auto;
  padding: 7px;
  border: 1px solid #E1E9F5;
  border-radius: 18px;
  background: #ffffff;
  box-shadow: var(--shadow-e2);
}
.search-suggestion {
  display: flex;
  width: 100%;
  min-height: 54px;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 8px 13px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--color-ink-900);
  text-align: left;
  cursor: pointer;
  transition: background-color 180ms var(--service-ease), color 180ms var(--service-ease);
}
.search-suggestion__copy { display: flex; min-width: 0; flex-direction: column; gap: 3px; }
.search-suggestion strong { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.search-suggestion small { color: var(--color-ink-600); font-size: 11px; }
.search-suggestion > svg { flex: 0 0 auto; color: var(--color-brand-700); }
.search-suggestion:hover, .search-suggestion[aria-selected="true"] { background: var(--color-brand-50); color: var(--color-brand-800); }
.search-suggestion-status { padding: 11px 3px 0; color: var(--color-ink-600); font-size: 12px; }
.search-suggestions-enter-active, .search-suggestions-leave-active { transition: opacity 200ms var(--service-ease), transform 200ms var(--service-ease); }
.search-suggestions-enter-from, .search-suggestions-leave-to { opacity: 0; transform: translateY(-6px) scale(0.99); }
.search-spotlight--reduced-motion .services-search-field,
.search-spotlight--reduced-motion .category-suggestion,
.search-spotlight--reduced-motion .search-suggestion,
.search-spotlight--reduced-motion .search-suggestions-enter-active,
.search-spotlight--reduced-motion .search-suggestions-leave-active { transition: none; }
.search-spotlight--reduced-motion .services-search-field:focus-within,
.search-spotlight--reduced-motion.services-search-stage--active .category-suggestion { transform: none; }
.search-clear {
  display: grid;
  width: 44px;
  height: 44px;
  flex: 0 0 auto;
  place-items: center;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-ink-600);
  cursor: pointer;
}
.search-clear:hover { background: var(--color-ink-100); color: var(--color-ink-900); }

.results-heading-row {
  display: flex;
  align-items: end;
  justify-content: space-between;
  gap: 20px;
}
.section-kicker { margin: 0 0 7px; font-size: 11px; text-transform: uppercase; }
.results-heading-row h2 {
  margin: 0;
  color: var(--color-ink-900);
  font-size: 22px;
  line-height: 1.3;
  letter-spacing: -0.025em;
  font-weight: 600;
}
.category-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 15px;
  border-radius: var(--radius-sm);
  background: var(--color-warning-50);
  color: var(--color-warning-800);
  font-size: 13px;
}
.category-error p { margin: 0; }
.category-error button, .clear-filters {
  min-height: 44px;
  padding: 0 10px;
  border: 0;
  background: transparent;
  color: var(--color-brand-700);
  font: inherit;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.services-results { border-top: 1px solid var(--color-ink-200); padding-top: 33px; }
.results-heading-row { align-items: end; margin-bottom: 22px; }
.results-heading-row h2 { font-size: 26px; }
.results-heading-row h2:focus { outline: 2px solid var(--color-brand-600); outline-offset: 5px; border-radius: 3px; }
.results-description { margin: 8px 0 0; color: var(--color-ink-600); font-size: 13px; }
.results-count { display: flex; align-items: baseline; gap: 6px; padding-bottom: 4px; color: var(--color-ink-600); font-size: 13px; white-space: nowrap; }
.results-count strong { color: var(--color-ink-900); font-family: var(--font-num); font-size: 16px; font-variant-numeric: tabular-nums; }

.service-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: stretch;
  gap: 16px;
  transition: opacity 180ms var(--service-ease);
}
.service-grid--busy { opacity: 0.68; }
.service-card {
  display: flex;
  min-width: 0;
  flex-direction: column;
  padding: 24px;
  border: 1px solid #e2e8f0;
  border-radius: var(--radius-lg);
  background: #ffffff;
  box-shadow: var(--shadow-e1);
  animation: service-card-enter 260ms var(--service-ease) both;
  transition: border-color 180ms var(--service-ease), box-shadow 180ms var(--service-ease), transform 180ms var(--service-ease);
}
.service-card:hover { border-color: var(--color-brand-300); box-shadow: var(--shadow-e2); transform: translateY(-2px); }
.service-card__top { display: flex; align-items: center; gap: 14px; margin-bottom: 14px; }
.service-card__meta { display: grid; min-width: 0; gap: 4px; }
.service-mark {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  flex: 0 0 auto;
  border: 0;
  background: transparent;
  padding: 0;
  overflow: visible;
  transition: transform 200ms var(--service-ease);
}
.service-card:hover .service-mark {
  transform: scale(1.07);
}
.service-mark__img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  filter: drop-shadow(0 4px 10px rgba(15, 23, 42, 0.08));
}
.service-category { color: var(--color-ink-600); font-size: 12px; font-weight: 500; }
.service-card__mode {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  align-self: flex-start;
  color: var(--color-ink-700);
  font-size: 11px;
  font-weight: 600;
}
.mode-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--color-ink-500); }
.service-card__mode--fixed { color: var(--color-brand-800); }
.service-card__mode--fixed .mode-dot { background: var(--color-brand-600); }
.service-card__mode--inspection { color: var(--color-warning-800); }
.service-card__mode--inspection .mode-dot { background: var(--color-warning-600); }
.service-card__title { min-height: 2.9em; margin: 0; font-size: 18px; line-height: 1.45; letter-spacing: -0.018em; font-weight: 600; text-wrap: balance; }
.service-card__title a { color: var(--color-ink-900); text-decoration: none; }
.service-card__title a:hover { color: var(--color-brand-700); text-decoration: underline; text-underline-offset: 3px; }
.service-card__description { display: -webkit-box; overflow: hidden; margin: 8px 0 0; color: var(--color-ink-600); font-size: 13px; line-height: 1.6; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.service-duration { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 16px 0 4px; color: var(--color-ink-600); font-size: 12px; }
.service-duration svg { color: var(--color-ink-500); }
.service-duration strong { margin-left: auto; color: var(--color-ink-700); font-weight: 600; white-space: nowrap; }
.service-price { display: flex; min-height: 80px; flex-direction: column; justify-content: center; gap: 6px; margin-top: auto; padding: 16px 0; border-bottom: 1px solid var(--color-ink-200); }
.service-price__label { color: var(--color-ink-600); font-size: 11px; }
.service-price > strong { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; color: var(--color-ink-900); font-size: 18px; line-height: 1.4; font-weight: 600; }
.service-price > strong small { color: var(--color-ink-600); font-size: 11px; font-weight: 500; white-space: nowrap; }
.service-price__range { color: var(--color-ink-700); font-size: 12px; }
.service-price__unknown { font-size: 12px !important; }
.service-card__actions { display: flex; min-height: 48px; align-items: center; justify-content: space-between; gap: 12px; padding-top: 16px; }
.service-details-link { display: inline-flex; min-height: 44px; align-items: center; gap: 5px; color: var(--color-brand-700); font-size: 12px; font-weight: 600; text-decoration: none; white-space: nowrap; }
.service-details-link svg { transition: transform 180ms var(--service-ease); }
.service-details-link:hover svg { transform: translateX(3px); }
.service-card__actions :deep(button) { min-height: 44px; padding-inline: 13px; font-size: 12px; }

.service-pagination__viewport { margin-top: 28px; }
.service-pagination__viewport :deep(button) { min-width: 44px; min-height: 44px; }
.service-pagination__viewport :deep(nav) { align-items: center; }
.service-pagination__viewport :deep([data-testid="pagination-summary"]) { color: var(--color-ink-700); }
.service-grid--loading .service-card { min-height: 274px; gap: 16px; animation: none; }
.skeleton-topline, .skeleton-bottomline { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.skeleton-bottomline { margin-top: auto; padding-top: 14px; border-top: 1px solid var(--color-ink-200); }

@keyframes service-card-enter {
  from { opacity: 0; transform: translateY(9px); }
  to { opacity: 1; transform: translateY(0); }
}

.public-services :is(a, button, input):focus-visible {
  outline: 2px solid var(--color-brand-600);
  outline-offset: 3px;
}
.public-services .services-search-field input:focus-visible { outline: 0; outline-offset: 0; }

@media (max-width: 1160px) {
  .category-cloud { flex-direction: row; flex-wrap: wrap; justify-content: center; }
  .category-row { display: contents; }
  .category-row .category-suggestion { width: auto; padding-inline: 10px; }
}

@media (max-width: 900px) {
  .public-services { width: min(100% - 40px, 1120px); padding-top: 43px; }
  .services-hero { align-items: center; gap: 24px; padding-bottom: 36px; }
  .services-hero h1 { max-width: 700px; font-size: clamp(36px, 6.5vw, 52px); }
  .service-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 560px) {
  .public-services { width: calc(100% - 32px); padding: 30px 0 72px; }
  .services-hero { gap: 22px; padding-top: 4px; padding-bottom: 29px; }
  .services-eyebrow { margin-bottom: 13px; }
  .services-hero h1 { font-size: clamp(34px, 9vw, 42px); line-height: 1.1; }
  .services-hero__lead { margin-top: 14px; font-size: 14px; }
  .services-hero__note { margin-top: 17px; font-size: 12px; }
  .services-search-panel { width: 100%; }
  .services-search-panel label { margin-bottom: 8px; }
  .services-search-field { min-height: 52px; gap: 9px; padding-inline: 12px; }
  .services-search-field input { font-size: 13px; }
  .services-search-panel > p { margin-top: 8px; font-size: 11px; }
  .category-suggestion { min-height: 44px; gap: 6px; padding-inline: 8px; font-size: 11px; }
  .search-suggestions { top: calc(100% + 7px); max-height: 38vh; padding: 5px; border-radius: 15px; }
  .search-suggestion { min-height: 50px; padding-inline: 10px; }
  .results-heading-row h2 { font-size: 21px; }
  .category-error { align-items: flex-start; flex-direction: column; gap: 5px; }
  .services-results { padding-top: 25px; }
  .results-heading-row { align-items: flex-start; margin-bottom: 17px; }
  .results-count { padding-top: 20px; font-size: 12px; }
  .service-grid { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .service-card { padding: 18px; }
  .service-card__title { min-height: 0; font-size: 17px; }
  .service-card__description { min-height: 0; }
  .service-pagination__viewport { margin-top: 22px; }
  .service-grid--loading .service-card { min-height: 248px; }
}

@media (prefers-reduced-motion: reduce) {
  .public-services *, .public-services *::before, .public-services *::after {
    scroll-behavior: auto !important;
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
/* W1.02 catalog layout: wider desktop canvas, compact search and a readable 2–4 column grid. */
.public-services {
  width: min(calc(100% - 48px), 1600px);
  padding-top: 30px;
  padding-bottom: 72px;
}

.services-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 18px;
  padding: 24px 0 38px;
  text-align: center;
}
.services-hero__copy { width: min(100%, 930px); }
.services-eyebrow { justify-content: center; margin-bottom: 12px; font-size: 12px; letter-spacing: 0.06em; }
.services-hero h1 {
  max-width: 100%;
  margin: 0 auto;
  font-size: clamp(36px, 3.8vw, 56px);
  line-height: 1.12;
  letter-spacing: -0.04em;
  text-wrap: balance;
}
.services-hero__lead { max-width: 60ch; margin: 12px auto 0; font-size: 15px; }
.services-search-stage { width: min(100%, 700px); margin: 3px auto 0; align-items: stretch; row-gap: 0; }
.services-search-panel { width: 100%; text-align: center; }
.services-search-panel label { margin-bottom: 8px; }
.services-search-panel > p { margin-top: 8px; }
.services-search-field { min-height: 60px; gap: 12px; padding-inline: 18px; border-radius: 14px; box-shadow: var(--shadow-e1); }
.services-search-field:focus-within { transform: none; box-shadow: 0 0 0 3px var(--color-brand-100), var(--shadow-e1); }
.services-search-field input { font-size: 16px; }
.services-search-field input[type="search"]::-webkit-search-cancel-button { appearance: none; -webkit-appearance: none; }
.services-search-field input[type="search"]::-ms-clear { display: none; width: 0; height: 0; }

.category-cloud {
  width: min(100%, 1320px);
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding-top: 8px;
}
.category-row { display: flex; width: 100%; flex-wrap: wrap; justify-content: center; gap: 8px; }
.category-row .category-suggestion { width: auto; min-width: 44px; justify-content: center; padding-inline: 13px; }
.category-more-toggle {
  min-height: 44px;
  margin-top: -3px;
  padding: 0 16px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--color-brand-700);
  font: inherit;
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
}
.category-more-toggle:hover { background: var(--color-brand-50); }
.category-more-toggle:focus-visible { outline: 2px solid var(--color-brand-600); outline-offset: 2px; }
.category-suggestion { width: auto; min-width: 44px; justify-content: flex-start; padding-inline: 13px; }
.category-suggestion { min-height: 44px; border-radius: 12px; background: #ffffff; border-color: #E1E9F5; box-shadow: none; font-size: 13px; transition: border-color 160ms ease, background-color 160ms ease, color 160ms ease; }
.category-suggestion:hover,
.category-suggestion--selected { box-shadow: inset 0 0 0 1px var(--color-brand-600); }
.category-suggestion:focus-visible { outline: 2px solid var(--color-brand-600); outline-offset: 2px; }
.category-error { grid-column: 1 / -1; margin: 0; padding: 12px 16px; border-radius: 12px; }

.services-results { padding-top: 26px; border-top-color: #E2E8F0; }
.results-heading-row { margin-bottom: 18px; }
.results-heading-row h2 { font-size: 24px; line-height: 1.25; letter-spacing: -0.025em; }
.results-description { margin-top: 5px; }
.results-count { gap: 7px; padding: 8px 12px; border: 1px solid #E1E9F5; border-radius: 10px; background: #ffffff; }
.results-count strong { font-size: 18px; }

.service-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; }
.service-card {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 16px;
  min-width: 0;
  min-height: 184px;
  padding: 20px;
  border: 1px solid #E1E9F5;
  border-radius: 20px;
  background: #ffffff;
  box-shadow: 0 2px 12px rgba(37, 99, 235, 0.04);
  animation: none;
  transition: border-color 180ms ease, box-shadow 180ms ease, transform 180ms ease;
}
.service-card:hover { border-color: var(--color-brand-300); box-shadow: 0 12px 28px rgba(37, 99, 235, 0.08); transform: translateY(-2px); }
.service-mark {
  width: 96px;
  height: 96px;
  border: 0;
  border-radius: 0;
  background: transparent;
  padding: 0;
  flex: 0 0 auto;
  overflow: visible;
}
.service-card__skeleton-art { width: 96px; flex: 0 0 96px; }
.service-card__body {
  display: flex;
  flex: 1 1 0%;
  min-width: 0;
  flex-direction: column;
  justify-content: space-between;
  align-self: stretch;
}
.service-card__head { display: flex; flex-direction: column; gap: 3px; }
.service-category { font-size: 12px; color: var(--color-ink-500); }
.service-card__title { min-height: 0; font-size: 17px; line-height: 1.35; font-weight: 700; }
.service-price { min-height: 0; padding: 10px 0 12px; margin-top: auto; border-bottom: 1px solid #E2E8F0; }
.service-price__label { font-size: 12px; }
.service-price > strong { font-size: 17px; }
.service-price__range { font-size: 12px; line-height: 1.45; }
.service-card__actions { padding-top: 12px; min-height: 0; }
.service-details-link { font-size: 13px; }
.service-card__actions :deep(button) { border-radius: 999px; min-height: 38px; padding-inline: 14px; }
.service-grid--busy { opacity: 0.72; }
.service-grid--loading .service-card { min-height: 184px; gap: 16px; }
.skeleton-bottomline { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: auto; padding-top: 12px; border-top: 1px solid #E2E8F0; }
.service-pagination__viewport { margin-top: 24px; }

@media (max-width: 1199px) {
  .service-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 899px) {
  .public-services { width: min(calc(100% - 40px), 760px); padding-top: 24px; }
  .services-hero { gap: 18px; padding-bottom: 28px; }
  .services-hero__copy { max-width: 760px; }
  .services-hero h1 { max-width: 100%; font-size: clamp(34px, 5.1vw, 48px); }
  .services-search-stage { width: min(100%, 700px); }
  .category-cloud { padding-top: 0; }
  .service-grid { grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr)); gap: 14px; }
  .service-mark { width: 84px; height: 84px; }
  .service-card__skeleton-art { width: 84px; flex: 0 0 84px; }
}
@media (max-width: 560px) {
  .public-services { width: calc(100% - 32px); padding: 20px 0 48px; }
  .services-hero { gap: 16px; padding-top: 7px; padding-bottom: 24px; }
  .services-hero h1 { font-size: clamp(29px, 8vw, 36px); }
  .services-hero__lead { margin-top: 8px; font-size: 14px; }
  .services-search-field { min-height: 54px; padding-inline: 14px; border-radius: 12px; }
  .services-search-field input { font-size: 15px; }
  .services-search-panel > p { font-size: 12px; }
  .category-cloud { gap: 8px; }
  .category-row { gap: 7px; }
  .category-row .category-suggestion { min-height: 44px; padding-inline: 10px; }
  .category-suggestion { gap: 6px; font-size: 12px; }
  .services-results { padding-top: 20px; }
  .results-heading-row { align-items: center; gap: 12px; margin-bottom: 14px; }
  .results-heading-row h2 { font-size: 21px; }
  .results-description { max-width: 34ch; font-size: 12px; }
  .results-count { flex-direction: column; align-items: flex-start; gap: 0; padding: 6px 9px; font-size: 11px; }
  .results-count strong { font-size: 16px; }
  .service-grid { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .service-card { min-height: 0; padding: 16px; gap: 14px; }
  .service-card__actions { flex-wrap: wrap; gap: 4px 12px; }
  .service-mark { width: 76px; height: 76px; }
  .service-card__skeleton-art { width: 76px; flex: 0 0 76px; }
  .service-card__title { min-height: 0; }
  .service-price { min-height: 0; }
  .service-pagination__viewport { margin-top: 18px; overflow-x: auto; }
  .service-pagination__viewport :deep(nav) { min-width: max-content; }
}
@media (prefers-reduced-motion: reduce) {
  .public-services *,
  .public-services *::before,
  .public-services *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
}

</style>
