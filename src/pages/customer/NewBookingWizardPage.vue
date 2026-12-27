<script setup lang="ts">
import { tidyAddressText } from '../../utils/address-text';
import { useAssistedDraftBooking } from '../../composables/useAssistedDraftBooking';
import { useBookingGuarantee } from '../../composables/useBookingGuarantee';
import { toast } from 'vue-sonner';
// src/pages/customer/NewBookingWizardPage.vue
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { getActivePinia } from 'pinia';
import { useRoute, useRouter } from 'vue-router';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  ChevronDown,
  LoaderCircle,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
  Play,
} from 'lucide-vue-next';
import { FhButton, FhConfirmDialog, FhMoney, FhSkeleton } from '../../components';
import BookingDraftBanner from '../../components/booking/BookingDraftBanner.vue';
import { describeBookingDraft, formatDraftExpiry, isBookingDraft } from '../../utils/booking-draft-summary';
import AssistedBookingIntro from '../../components/booking/AssistedBookingIntro.vue';
import BookingDeviceDetails from '../../components/booking/BookingDeviceDetails.vue';
import BookingModeSwitch from '../../components/booking/BookingModeSwitch.vue';
import BookingGuaranteeChoice from '../../components/booking/BookingGuaranteeChoice.vue';
import BookingStepDock from '../../components/booking/BookingStepDock.vue';
import BookingSummary, { type SummaryDevice } from '../../components/booking/BookingSummary.vue';
import BookingNoticeBanner from '../../components/booking/BookingNoticeBanner.vue';
import PhoneVerifyNotice from '../../components/account/PhoneVerifyNotice.vue';
import { isPhoneNotVerified } from '../../utils/phone-verification';
import { summarizeVisitDevicePrices, type SummaryPrice } from '../../components/booking/visit-device-pricing';
import { useStepHistory } from '../../components/booking/use-step-history';
import { catalogPriceLabel, deviceFactsText, readableScope } from '../../components/booking/booking-price';
import CompactServiceCard from '../../components/booking/CompactServiceCard.vue';
import ServiceDetailsDialog from '../../components/booking/ServiceDetailsDialog.vue';
import {
  filterCatalogServices,
  fixedPriceValue,
  flattenServiceCatalog,
  isServiceBookable,
  normalizePricingMode,
  type BookingCatalogService,
} from '../../components/booking/booking-service-catalog';
import BookingSessionPicker from '../../components/customer/BookingSessionPicker.vue';
import FailedRepairBookingForm from '../../components/customer/FailedRepairBookingForm.vue';
import InterruptionRebookForm from '../../components/customer/InterruptionRebookForm.vue';
import { useAuthStore } from '../../stores/auth.store';
import { catalogApi, type ServiceCategory, type ServiceItem } from '../../api/catalog.api';
import type { BookingDeviceAttributes, CatalogPricingPreview } from '../../api/catalog-pricing.api';
import { useReferenceData } from '../../composables/useCachedQuery';
import { queryKeys } from '../../lib/query-keys';
import { profileApi, type UserAddress } from '../../api/profile.api';
import { bookingsApi } from '../../api/bookings.api';
import { VISIT_DEVICE_LIMIT as MAX_VISIT_DEVICE_LIMIT, visitGroupsApi, type CreateVisitDto, type VisitDeviceInput } from '../../api/visit-groups.api';
import { bookingPhotoUploadExpiry, renewExpiredBookingPhotos } from '../../utils/booking-photo-expiry';
import { bookingDraftsApi, type BookingDraft, type BookingDraftSubmitRequest, type SafeDraftItem, type SafeDraftSnapshot } from '../../api/booking-drafts.api';
import { catalogPricingApi } from '../../api/catalog-pricing.api';
import { photosByAppliance, setAiVisitDraft, takeAiVisitDraft, type AiVisitDevice } from '../../composables/aiVisitDraft';
import { AI_MAX_IMAGES } from '../../api/ai.api';
import { AI_VISIT_DEVICE_LIMIT, ASSISTANT_GREETING, DESCRIBE_BEFORE_SEND, bookingRecap, useAiConversation, useSharedAiConversation } from '../../composables/useAiConversation';
import { looksLikeImage, normalizeForUpload, prepareForAi } from '../../utils/image-for-ai';
import AiConversationThread from '../../components/chat/AiConversationThread.vue';
import { useFillViewport } from '../../composables/useFillViewport';
import { mediaApi, ALLOWED_MEDIA_MIME_TYPES, MAX_MEDIA_SIZE_BYTES } from '../../api/media.api';
import { SLOT_SHORT, isSessionUpcoming, sessionDayLabel, upcomingSessions, type BookingMode, type BookingSlot } from '../../utils/booking-session';
import { toUserFacingMessage, userFacingError } from '../../utils/user-facing-error';
import { serviceAreaPausedMessage } from '../../utils/service-area-paused';
import { formatCurrencyVND } from '../../utils/formatters';
import { inspectionFeeApi } from '../../api/inspection-fee.api';
import { deviceMayNeedInspection, inspectionConsentPayload, inspectionFeeError, showsInspectionConsent, type InspectionFeePolicy } from '../../utils/inspection-fee';
import { getServiceArtworkUrl } from '../../utils/service-presentation';
import { ASSISTED_BRAND_MAX, type AssistedBookingData, type AssistedRequest } from '../../api/assisted-booking-drafts.api';
import { customerDraftBookingPath, customerLineName, customerLineValue } from '../../utils/assisted-draft';
import { assistedDraftBookingPath, assistedDraftIdOf } from '../../utils/booking-form-key';

const route = useRoute();
const router = useRouter();
// Dedicated failed-repair entry: only authenticated server drafts, never URL-prefilled content.
const isFailedRepairEntry = computed(() => route.query.repairFailure !== undefined);
const isInterruptionRebookEntry = computed(() => route.query.interruptionRebook !== undefined);
const interruptionSourceBookingId = computed(() => typeof route.query.interruptionRebook === 'string' ? route.query.interruptionRebook : '');
const interruptionSources = computed(() => {
  const value = route.query.sourceBookingIds;
  return typeof value === 'string' ? value.split(',') : value === undefined ? undefined : [];
});
const interruptionCustomerId = computed(() => useAuthStore().user?.id ?? '');
const failedRepairSources = computed(() => {
  const value = route.query.repairFailure;
  return (typeof value === 'string' ? value.split(',') : []).filter(Boolean);
});
const failedRepairCustomerId = computed(() => isFailedRepairEntry.value ? useAuthStore().user?.id ?? '' : '');
const setBookingLayoutWidth = inject<(wide: boolean) => void>('customer-booking-layout-width', () => {});

/**
 * Two forms on one page. /app/bookings/new: the customer knows what they need
 * and picks the service; no AI anywhere. /app/bookings/ai: the customer only
 * describes the problem, the assistant diagnoses it and chooses the service,
 * and only then can the customer change it.
 */
const isAiFlow = route.meta?.bookingFlow === 'ai';
/**
 * PO 27/12/2026: the same form filled from a draft FixHome prepared (?assistedDraft=<id>, opened from the support chat).
 * The draft is read from the server; the service stays the one prepared; confirming only ever accepts that draft and
 * never sends a booking of its own. The customer's own saved draft is not read, changed or used here.
 */
const assistedDraftId = isAiFlow ? '' : assistedDraftIdOf(route.query);
const assisted = assistedDraftId ? useAssistedDraftBooking(assistedDraftId, { onContent: fillFromAssistedDraft }) : null;
/** Reactive views for the template; all empty on the customer's own form. */
const assistedDraft = computed(() => assisted?.draft.value ?? null);
/** A new address is added in its own tab: what is being filled in here is not saved anywhere else. */
const newTab = assisted ? '_blank' : undefined;
const assistedOpen = computed(() => !assisted || assisted.view.value === 'open');
/** The brand FixHome wrote down; the price questions never ask for it. */
const assistedBrand = ref('');
const step = ref(1);
const aiBookingPanel = ref<HTMLElement | null>(null);
const aiBookingHeight = useFillViewport(aiBookingPanel, 240);
const aiServicesOpen = ref(false);
if (!isFailedRepairEntry.value && !isInterruptionRebookEntry.value) useStepHistory(step, router, route);
watch(step, (currentStep, previous) => {
  setBookingLayoutWidth(currentStep === 2 || currentStep === 3 || (!isAiFlow && currentStep === 1));
  // A new step starts at its top, never mid-page under the header (PO 20/10/2026).
  if (previous !== undefined && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
}, { immediate: true });
const loading = ref(false);
/**
 * The create request could have reached the server (network error, timeout)
 * but no answer came back. The server may have committed, so the client never
 * sends that booking again by itself; the customer checks their orders first.
 */
const submitOutcomeUnknown = ref(false);
const currentBookingDraft = ref<BookingDraft | null>(null);
const draftPromptVisible = ref(false);
const draftBusy = ref(false);
const draftNotice = ref('');
const draftWarning = ref('');
const restoredPhotoNotice = ref(false);
const restoredServerDraft = ref(false);
const confirmDiscardDraftOpen = ref(false);
const pendingDraftSubmit = ref<{
  draftId: string;
  expectedVersion: number;
  operationKey: string;
  request: BookingDraftSubmitRequest;
} | null>(null);

const pendingVisitLimitReached = ref(false);
const pendingLimitMessage = ref('');
// FINAL F05: the address's service area stopped taking new repair orders; the draft and devices stay.
const areaPausedMessage = ref('');

function isPendingVisitLimitError(error: unknown): { isLimit: boolean; message: string } {
  const errObj = error as {
    response?: {
      status?: number;
      data?: {
        error?: { code?: string; message?: string; details?: unknown };
        message?: string;
        code?: string;
      };
    };
  } | undefined;

  const data = errObj?.response?.data;
  const code = data?.error?.code || data?.code;
  const message = data?.error?.message || data?.message;

  if (code === 'PENDING_VISIT_LIMIT_REACHED') {
    return {
      isLimit: true,
      message: typeof message === 'string' && toUserFacingMessage(message, '')
        ? toUserFacingMessage(message, '')
        : 'Bạn đang có 2 lượt sửa chữa chờ kỹ thuật viên nhận. Hãy xem các yêu cầu hiện tại hoặc hủy một yêu cầu trước khi đặt tiếp.',
    };
  }

  if (typeof message === 'string') {
    const lower = message.toLowerCase();
    if (
      lower.includes('hai lượt sửa chữa chờ') ||
      lower.includes('chờ kỹ thuật viên nhận') ||
      lower.includes('pending_visit_limit_reached') ||
      lower.includes('giới hạn yêu cầu đang chờ')
    ) {
      return { isLimit: true, message: toUserFacingMessage(message, 'Bạn đang có 2 lượt sửa chữa chờ kỹ thuật viên nhận. Hãy xem các yêu cầu hiện tại hoặc hủy một yêu cầu trước khi đặt tiếp.') };
    }
  }

  return { isLimit: false, message: '' };
}

async function saveDraftQuietly() {
  try {
    if (!isAiFlow && !assisted && hasBookingInput()) {
      const saved = await bookingDraftsApi.save(buildSafeDraftSnapshot(), currentBookingDraft.value?.version ?? null);
      currentBookingDraft.value = saved;
    }
  } catch (err) {
    console.warn('[NewBookingWizardPage] auto-save draft quietly failed:', err);
  }
}

async function handleViewPendingRequests() {
  await saveDraftQuietly();
  router.push('/app/orders?filter=pending');
}

function handleDismissPendingLimit() {
  pendingVisitLimitReached.value = false;
}

function showAreaPaused(message: string) {
  areaPausedMessage.value = message;
  submitOutcomeUnknown.value = false;
  void saveDraftQuietly();
}

async function chooseAnotherAddress() {
  step.value = 2;
  await nextTick();
  const section = document.querySelector<HTMLElement>('[aria-labelledby="booking-address-title"]');
  section?.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  document.querySelector<HTMLButtonElement>('[data-testid="booking-address-toggle"]')?.focus({ preventScroll: true });
}

// Form state
const categories = ref<ServiceCategory[]>([]);
const selectedCategoryId = ref('');
const searchQuery = ref('');
const selectedServiceId = ref<string | null>(null);
/** A service fetched by id for a deep link, kept even when not inside the loaded pages. */
const hydratedService = ref<ServiceItem | null>(null);
const deepLinkError = ref<string | null>(null);
const deepLinkLoading = ref(false);
/** Bumped on every explicit choice or link change so a stale link reply can never win. */
let linkRequestToken = 0;
let initialLinkPending = true;
let explicitServiceIntent = false;
const description = ref('');
// The urgency slider left the form (PO 18/10/2026): "Tới ngay" in the time step says it.
// The booking keeps the standard level the API defaults to, as the mobile app sends.
const urgency = 'NORMAL' as const;
const quantity = ref(1);
const userModifiedDescription = ref(false);

/**
 * Several devices in one visit (PO 21/10/2026): the customer finishes one
 * device, taps "Thêm thiết bị khác", and the next one starts with the same
 * address and time. One technician repairs them all and the customer pays
 * once. At most five; at the limit, an explicit support request is available
 * through the existing consultation API (hotline remains server-provided/nullable).
 * Only the form where the customer picks the service, and only while the
 * server has the feature on.
 */
const visitEnabled = ref(false);
// Same as mobile and the backend's VISIT_GROUP_DEVICE_LIMIT when the contact read fails or is malformed.
const visitDeviceLimit = ref(MAX_VISIT_DEVICE_LIMIT);
const visitGrouping = ref(false);
interface BookingPhotoDraft {
  localId: number;
  previewUrl: string;
  uploadId: string | null;
  /** When the server drops this upload if it is still not in a booking; unknown for photos from a saved draft. */
  uploadExpiresAt?: number | null;
  /** Saved group photos may be re-edited after their original File is released. */
  file: File | null;
}
interface SavedVisitDevice {
  key: string;
  input: VisitDeviceInput;
  serviceName: string;
  deviceText: string | null;
  price: SummaryPrice;
  photos: BookingPhotoDraft[];
}
interface ActiveDeviceDraft {
  serviceId: string | null;
  hydratedService: ServiceItem | null;
  deepLinkError: string | null;
  description: string;
  userModifiedDescription: boolean;
  deviceAttributes: BookingDeviceAttributes;
  selectedVariantCode: string | null;
  catalogPricingPreview: CatalogPricingPreview | null;
  uploadedPhotos: BookingPhotoDraft[];
  quantity: number;
  pickerOpen: boolean;
  selectedCategoryId: string;
  searchQuery: string;
  servicesExpanded: boolean;
}
const extraDevices = ref<SavedVisitDevice[]>([]);
const savedDevicesExpanded = ref(true);

/**
 * Appliances the assistant suggested booking together (?visit=ai&aiSession=).
 * They are not saved blindly: each is loaded into the device editor in turn,
 * service chosen and the customer's words filled in, and the customer checks
 * it (type of machine, photos) and saves it like any device they add.
 */
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const aiVisitSession = (() => {
  if (isAiFlow || route.query.visit !== 'ai') return null;
  const raw = typeof route.query.aiSession === 'string' ? route.query.aiSession : '';
  return SESSION_ID_PATTERN.test(raw) ? raw : null;
})();
const aiVisitDevices = ref<AiVisitDevice[]>(aiVisitSession ? takeAiVisitDraft(aiVisitSession) : []);
const aiVisitQueue = ref<AiVisitDevice[]>([...aiVisitDevices.value]);
const aiVisitCurrent = ref<AiVisitDevice | null>(null);
/** Suggested appliances not yet saved: continuing now would drop them without a word. */
const aiVisitWaiting = computed(() => visitGrouping.value && aiVisitQueue.value.length > 0);
const visitContactLoaded = ref(false);
let aiVisitStarted = false;
const editingSavedDeviceKey = ref<string | null>(null);
const savedDeviceEditorBackup = ref<ActiveDeviceDraft | null>(null);
const recentlyRemovedDevice = ref<{ device: SavedVisitDevice; index: number } | null>(null);
const visitHotline = ref<string | null>(null);
const consultationMessage = ref('');
const consultationSubmitting = ref(false);
const consultationSent = ref(false);
const consultationOpen = ref(false);
const consultationError = ref('');
const consultationOutcomeUnknown = ref(false);
const singleSwitchOpen = ref(false);
const singleDeviceKey = ref('');
const showVisitSupport = computed(() => visitEnabled.value && !isAiFlow && visitGrouping.value
  && (extraDevices.value.length === visitDeviceLimit.value
    || (!aiVisitSession && extraDevices.value.length === visitDeviceLimit.value - 1)));
const consultationDevices = computed(() => {
  const names = extraDevices.value.map((device, index) => `Máy ${index + 1}: ${device.serviceName}`.slice(0, 120));
  if (!editingSavedDeviceKey.value && selectedService.value && names.length < visitDeviceLimit.value) {
    names.push(`Máy ${names.length + 1}: ${selectedService.value.name}`.slice(0, 120));
  }
  return names;
});
const devicePricingRevision = ref(0);
const visitKey = `visit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
let nextVisitDeviceKey = 0;
const currentDeviceUnits = computed(() => {
  if (!selectedServiceId.value) return 0;
  return visitGrouping.value ? 1 : isFixedPrice.value ? quantity.value : 1;
});
const visitDeviceCount = computed(() => extraDevices.value.length
  + (editingSavedDeviceKey.value ? 0 : currentDeviceUnits.value));
const canAddDevice = computed(() => visitDeviceCount.value < visitDeviceLimit.value);
// The last editor saves and advances in one action, without ever opening another
// draft beyond the cap. BUG 239/240 (21/11/2026): the assistant's devices follow
// the same rule once none is waiting, and while one is waiting the main action
// saves this one and opens the next, so "Thêm thiết bị" is only for one more machine.
const aiNextDeviceName = computed(() => (aiVisitWaiting.value ? aiVisitQueue.value[0]?.nameVi.toLowerCase() ?? '' : ''));
const canSaveAndNextAi = computed(() => aiVisitWaiting.value && !!selectedServiceId.value && !editingSavedDeviceKey.value);
const canSaveLastAndContinue = computed(() => !isAiFlow && !aiVisitWaiting.value && visitGrouping.value
  && extraDevices.value.length === visitDeviceLimit.value - 1 && !!selectedServiceId.value && !editingSavedDeviceKey.value);
const canSaveAndContinue = computed(() => !isAiFlow && !aiVisitWaiting.value && visitGrouping.value
  && extraDevices.value.length > 0 && extraDevices.value.length < visitDeviceLimit.value
  && !!selectedServiceId.value && !editingSavedDeviceKey.value);
const canContinueFromStep1 = computed(() => !singleSwitchOpen.value && ((!!editingSavedDeviceKey.value || canSaveAndContinue.value || canSaveAndNextAi.value)
  ? isCatalogV2PreviewReady.value && !loading.value && !uploadingPhoto.value
  : !editingSavedDeviceKey.value && (
  selectedServiceId.value
    ? extraDevices.value.length === 0 && !aiVisitWaiting.value && isCatalogV2PreviewReady.value && visitDeviceCount.value <= visitDeviceLimit.value
    : extraDevices.value.length > 0
)));
const onlySavedDeviceFallback = computed(() => (
  visitGrouping.value && extraDevices.value.length === 1 && !selectedServiceId.value && !editingSavedDeviceKey.value
));
const isDraggingPhoto = ref(false);

// P012: facts the customer reported for the selected catalog service and the
// variant code the server confirmed. Both are cleared whenever the service
// changes; a variant code is only ever submitted after GET
// /services/:id/catalog-v2-pricing answered FIXED_PRICE for it.
const deviceAttributes = ref<BookingDeviceAttributes>({});
const selectedVariantCode = ref<string | null>(null);
// The latest server answer for the selected service. Later steps (the step-4
// recap) repeat only what the server said: a confirmed tier with its scope, or
// a grounded nonbinding range; never a locally computed price.
const catalogPricingPreview = ref<CatalogPricingPreview | null>(null);
const catalogPricingConfirmed = computed(() => (
  catalogPricingPreview.value?.status === 'FIXED_PRICE' ? catalogPricingPreview.value.selectedVariant : null
));
const catalogLaborRange = computed(() => (
  catalogPricingPreview.value?.status === 'INSPECTION_REQUIRED' ? catalogPricingPreview.value.priceRange : null
));

function resetCatalogV2Pricing() {
  deviceAttributes.value = {};
  selectedVariantCode.value = null;
  catalogPricingPreview.value = null;
}

/** Originals above this are refused; anything under it is shrunk before upload. */
const MAX_ORIGINAL_PHOTO_BYTES = 30 * 1024 * 1024;

const uploadedPhotos = ref<BookingPhotoDraft[]>([]);
const uploadingPhoto = ref(false);
const photoInput = ref<HTMLInputElement | null>(null);
const isPhotoFlowDisposed = ref(false);
const isPageDisposed = ref(false);
const activePhotoPreviewUrls = new Set<string>();
let nextPhotoLocalId = 0;

const createPhotoPreviewUrl = (file: File) => {
  const previewUrl = URL.createObjectURL(file);
  activePhotoPreviewUrls.add(previewUrl);
  return previewUrl;
};

const revokePhotoPreviewUrl = (previewUrl: string) => {
  const savedOwnerExists = extraDevices.value.some((device) => device.photos.some((photo) => photo.previewUrl === previewUrl))
    || recentlyRemovedDevice.value?.device.photos.some((photo) => photo.previewUrl === previewUrl) === true;
  if (savedOwnerExists) return;
  if (!activePhotoPreviewUrls.delete(previewUrl)) return;
  URL.revokeObjectURL(previewUrl);
};

const removePhotoByLocalId = (localId: number) => {
  const index = uploadedPhotos.value.findIndex((photo) => photo.localId === localId);
  if (index < 0) return false;
  const [photo] = uploadedPhotos.value.splice(index, 1);
  revokePhotoPreviewUrl(photo.previewUrl);
  return true;
};

const addresses = ref<UserAddress[]>([]);
const selectedAddressId = ref('');
watch(selectedAddressId, () => { areaPausedMessage.value = ''; });
const isAddressDropdownOpen = ref(false);
const toggleAddressDropdown = () => {
  isAddressDropdownOpen.value = !isAddressDropdownOpen.value;
};
const selectAddress = (id: string) => {
  selectedAddressId.value = id;
  isAddressDropdownOpen.value = false;
};
const selectedAddress = computed(() => addresses.value.find((a) => a.id === selectedAddressId.value));
// Sessions: morning 8-12, afternoon 13-18 or evening 18-23 of one day, Vietnam
// time, at most one booking per technician per session; or "come now".
const bookingMode = ref<BookingMode>('scheduled');
const selectedSession = ref<{ date: string; slot: BookingSlot } | null>(null);
const customerNote = ref('');
const sessions = ref(upcomingSessions(14));

const formattedScheduleDisplay = computed(() => {
  if (bookingMode.value === 'urgent') return 'Tới ngay (kỹ thuật viên gần bạn nhất đang rảnh)';
  if (!selectedSession.value) return 'Chưa chọn khung giờ';
  return `${sessionDayLabel(selectedSession.value.date)} • ${SLOT_SHORT[selectedSession.value.slot]}`;
});

/** The chosen schedule as the server takes it, or the reason it cannot be sent yet. */
function scheduleForBooking(): { mode: BookingMode; date?: string; slot?: BookingSlot } | { error: string } {
  if (bookingMode.value === 'urgent') return { mode: 'urgent' };
  const chosen = selectedSession.value;
  if (!chosen) return { error: 'Vui lòng chọn ngày và khung giờ (08:00–12:00, 13:00–18:00 hoặc 18:00–23:00).' };
  if (!isSessionUpcoming(chosen.date, chosen.slot)) {
    return { error: 'Khung giờ bạn chọn đã hết thời gian nhận đặt lịch. Vui lòng chọn khung giờ khác.' };
  }
  return { mode: 'scheduled', date: chosen.date, slot: chosen.slot };
}

// ── Service catalog: the one loaded catalog, filtered locally ──────────────
// `GET /categories` returns the nested catalog. Search and the category
// chips filter that loaded set (no server paging is claimed); the selection is
// independent of any filter and of the page the service would be on.
const allServices = computed<BookingCatalogService[]>(() => flattenServiceCatalog(categories.value));

const categoryFilters = computed(() =>
  categories.value.map((cat) => ({ id: cat.id, name: cat.name, count: cat.services?.length ?? 0 })),
);

const matchingServices = computed(() =>
  filterCatalogServices(allServices.value, {
    categoryId: selectedCategoryId.value,
    query: searchQuery.value,
  }),
);
const servicesExpanded = ref(false);
const isDefaultCatalog = computed(() => !selectedCategoryId.value && !searchQuery.value.trim());
const visibleServices = computed(() => isDefaultCatalog.value && !servicesExpanded.value
  ? matchingServices.value.slice(0, 8) : matchingServices.value);
watch([selectedCategoryId, searchQuery], () => { servicesExpanded.value = false; });

/**
 * The one loaded service with this id, whether it came from the catalog or was
 * hydrated by a deep link. The selection and the details dialog both look up
 * whatever they show through here, so they can never disagree.
 */
function findServiceById(id: string | null): BookingCatalogService | ServiceItem | null {
  if (!id) return null;
  const loaded = allServices.value.find((service) => service.id === id);
  if (loaded) return loaded;
  if (hydratedService.value?.id === id) return hydratedService.value;
  return null;
}

const selectedService = computed<BookingCatalogService | ServiceItem | null>(() => findServiceById(selectedServiceId.value));

/** V2 service codes are owner-approved catalog codes, distinct from legacy IDs. */
const isCatalogV2Selection = computed(() => /^[A-Z]{2}-\d{2}$/.test(selectedService.value?.code ?? ''));
/** A customer must see a current server-confirmed S or inspection result BEFORE moving on. */
const isCatalogV2PreviewReady = computed(() => {
  if (isAiFlow) return true; // Toàn's separate AI flow submits no self-confirmed V2 tier.
  if (!isCatalogV2Selection.value) return true; // Preserve legacy Booking without a V2 endpoint.
  const service = selectedService.value;
  const preview = catalogPricingPreview.value;
  if (!service || !preview || preview.serviceId !== service.id || preview.serviceCode !== service.code) return false;
  if (preview.status === 'FIXED_PRICE') {
    return preview.bindingReady && !!preview.selectedVariant
      && preview.selectedVariant.variantCode === selectedVariantCode.value;
  }
  return preview.status === 'INSPECTION_REQUIRED'
    && !preview.bindingReady && selectedVariantCode.value === null;
});

function requireCatalogV2Preview(): boolean {
  if (isCatalogV2PreviewReady.value) return true;
  toast.warning('Vui lòng chờ hệ thống xác nhận giá hoặc chọn Thử lại trước khi tiếp tục.');
  return false;
}

/** The category label of whatever service was handed in, wherever it came from. */
function categoryNameOf(service: BookingCatalogService | ServiceItem | null): string | null {
  if (!service) return null;
  if ('categoryName' in service && service.categoryName) return service.categoryName;
  return categories.value.find((cat) => cat.id === service.categoryId)?.name ?? null;
}

const selectedCategoryName = computed(() => categoryNameOf(selectedService.value));

const selectedPriceMode = computed(() => normalizePricingMode(selectedService.value?.pricingMode));
const selectedFixedPrice = computed(() => fixedPriceValue(selectedService.value));
const isFixedPrice = computed(() => selectedPriceMode.value === 'fixed_price');
const totalFixedAmount = computed(() => (selectedFixedPrice.value ?? 0) * quantity.value);

/** The selection lives outside the current filters: keep it, explain it, never drop it. */
const selectedOutsideFilter = computed(() => {
  const service = selectedService.value;
  if (!service || !selectedServiceId.value) return false;
  return !visibleServices.value.some((item) => item.id === service.id);
});

// ── What the summary card and the review repeat (PO 20/10/2026) ──────────────
/** Services grouped by category while the whole catalog shows; one plain list when filtered. */
const serviceGroups = computed(() => {
  if (selectedCategoryId.value || searchQuery.value.trim()) return [{ name: '', items: visibleServices.value }];
  const groups: Array<{ name: string; items: BookingCatalogService[] }> = [];
  for (const svc of visibleServices.value) {
    const name = svc.categoryName || 'Khác';
    const group = groups.find((g) => g.name === name);
    if (group) group.items.push(svc); else groups.push({ name, items: [svc] });
  }
  return groups;
});

/** "Treo tường · ≤ 1,5 HP": the facts the customer gave, else the confirmed scope. */
const deviceSummaryText = computed(() => {
  const facts = deviceFactsText(deviceAttributes.value);
  if (facts) return facts;
  const scope = catalogPricingConfirmed.value?.scopeVi;
  return scope ? readableScope(scope) : null;
});

const positive = (value: unknown): number | null => (typeof value === 'number' && value > 0 ? value : null);
/** The one price the summary shows: blue only once the server confirmed it. */
const summaryPrice = computed<SummaryPrice>(() => {
  const service = selectedService.value;
  if (!service) return { kind: 'none' };
  const confirmed = catalogPricingConfirmed.value;
  if (confirmed) return { kind: 'firm', amount: confirmed.laborPriceVnd };
  const range = catalogLaborRange.value;
  if (range) return { kind: 'range', min: range.minLaborVnd, max: range.maxLaborVnd };
  if (isFixedPrice.value && selectedFixedPrice.value !== null) return { kind: 'firm', amount: totalFixedAmount.value };
  const summary = service.priceSummary;
  const min = positive(summary?.minLaborVnd);
  const max = positive(summary?.maxLaborVnd);
  if (summary?.kind === 'fixed_range' && min !== null && max !== null) {
    return min < max ? { kind: 'range', min, max } : { kind: 'firm', amount: min };
  }
  if (summary?.kind === 'inspection_reference') return { kind: 'survey', from: min ?? positive(summary.suggestedLaborVnd), to: max };
  return { kind: 'survey', from: null, to: null };
});

const visitSummaryDevices = computed<SummaryDevice[] | undefined>(() => {
  if (!visitGrouping.value || isAiFlow) return undefined;
  const devices: SummaryDevice[] = extraDevices.value.map((device, index) => ({
    label: `Máy ${index + 1}`,
    serviceName: device.serviceName,
    deviceText: device.deviceText,
    price: device.price,
  }));
  if (selectedServiceId.value && selectedService.value && !editingSavedDeviceKey.value) {
    devices.push({
      label: `Máy ${devices.length + 1}`,
      serviceName: selectedService.value.name,
      deviceText: deviceSummaryText.value,
      price: summaryPrice.value,
    });
  }
  return devices.length ? devices : undefined;
});

const visitSummaryPrice = computed<SummaryPrice>(() => visitSummaryDevices.value
  ? summarizeVisitDevicePrices(visitSummaryDevices.value.map((device) => device.price))
  : summaryPrice.value);

// ── Inspection fee (Phí kiểm tra): shown and agreed once per request; the server decides and freezes it ──
const inspectionPolicy = ref<InspectionFeePolicy | null>(null);
const inspectionPolicyLoading = ref(false);
const inspectionPolicyFailed = ref(false);
const inspectionConsentChecked = ref(false);
/** The server refused the request for a missing or outdated consent: the block stays shown. */
const inspectionServerAsked = ref(false);
const inspectionNotice = ref('');
let inspectionPolicyRead = 0;
/** A device without a firm price (no confirmed variant, not fixed-price) may be charged the fee. */
const anyInspectionDevice = computed(() => {
  const current = selectedServiceId.value && !editingSavedDeviceKey.value
    ? [deviceMayNeedInspection(selectedService.value?.pricingMode, selectedVariantCode.value)] : [];
  const saved = extraDevices.value.map((device) =>
    deviceMayNeedInspection(findServiceById(device.input.serviceId)?.pricingMode, device.input.selectedVariantCode));
  return [...current, ...saved].some(Boolean);
});
const showInspectionFee = computed(() => showsInspectionConsent(inspectionPolicy.value, anyInspectionDevice.value, inspectionServerAsked.value));
/**
 * Submit waits only for a shown fee that is not agreed yet (or, after the server asked,
 * for the policy to be read again). An unknown or unreadable policy never blocks: the
 * request goes without consent and the server answers 422/409 when a fee applies.
 */
const inspectionBlocksSubmit = computed(() =>
  showInspectionFee.value && (!inspectionPolicy.value || !inspectionConsentChecked.value));

async function loadInspectionPolicy() {
  const read = ++inspectionPolicyRead;
  inspectionPolicyLoading.value = true;
  inspectionPolicyFailed.value = false;
  try {
    const next = await inspectionFeeApi.policy();
    if (read !== inspectionPolicyRead) return;
    const previous = inspectionPolicy.value;
    if (previous && (previous.policyVersion !== next.policyVersion || previous.enabled !== next.enabled)) inspectionConsentChecked.value = false;
    inspectionPolicy.value = next;
  } catch {
    if (read === inspectionPolicyRead) inspectionPolicyFailed.value = true;
  } finally {
    if (read === inspectionPolicyRead) inspectionPolicyLoading.value = false;
  }
}

/** 422 consent required / 409 policy changed: show the current policy again, unticked. */
function handleInspectionFeeError(error: unknown): boolean {
  const fee = inspectionFeeError(error);
  if (!fee || fee.code === 'INSPECTION_FEE_ACK_REQUIRED') return false;
  inspectionServerAsked.value = true;
  inspectionConsentChecked.value = false;
  inspectionNotice.value = fee.code === 'INSPECTION_FEE_POLICY_CHANGED'
    ? 'Phí kiểm tra vừa thay đổi, vui lòng xem lại và xác nhận.'
    : 'Vui lòng đọc và đồng ý phí kiểm tra trước khi gửi yêu cầu.';
  submitOutcomeUnknown.value = false;
  if (fee.policy) {
    ++inspectionPolicyRead;
    inspectionPolicy.value = fee.policy;
    inspectionPolicyFailed.value = false;
    inspectionPolicyLoading.value = false;
  } else {
    // An older read (e.g. "off") must not hide the block the server just asked for.
    inspectionPolicy.value = null;
    void loadInspectionPolicy();
  }
  toast.warning(inspectionNotice.value);
  return true;
}

// ── Optional guarantee: read at the confirm step only; not offered shows nothing, not readable says so with a retry ──
const guarantee = useBookingGuarantee({
  returnPath: () => (isAiFlow ? '/app' : assisted ? router.resolve(assistedDraftBookingPath(assistedDraftId)).fullPath : '/app/bookings/new?resumeDraft=1'),
  // A saved draft the customer has not looked at yet is never overwritten.
  beforeTopUp: () => (draftPromptVisible.value ? undefined : saveDraftQuietly()),
});

/** The server refused the guarantee: nothing was booked, the form stays and the customer decides again. */
function handleGuaranteeError(error: unknown): boolean {
  if (!guarantee.handleError(error)) return false;
  submitOutcomeUnknown.value = false;
  toast.warning(guarantee.notice.value);
  return true;
}

/**
 * No answer about a booking sent directly: it may exist. While the guarantee is offered a gateway error counts too,
 * because a second try after changing the choice would open, or add, a booking with the other choice.
 */
function isOutcomeUnknown(error: unknown): boolean {
  const response = (error as { response?: { status?: number } } | undefined)?.response;
  if (!response) return true;
  return guarantee.shown.value && (response.status === 408 || Number(response.status) >= 500);
}

function serviceArtworkUrlById(serviceId: string | null | undefined, fallbackName?: string | null): string {
  const service = findServiceById(serviceId ?? null);
  if (service) {
    return getServiceArtworkUrl({
      code: service.code,
      slug: service.slug,
      name: service.name,
      categoryName: categoryNameOf(service),
    });
  }
  return getServiceArtworkUrl({ name: fallbackName ?? null });
}

/** Presentation only: saved and current machines share one final-review row. */
const reviewDevices = computed(() => {
  const devices = extraDevices.value.map((device) => ({
    key: device.key,
    savedKey: device.key as string | null,
    serviceName: device.serviceName,
    artworkUrl: serviceArtworkUrlById(device.input.serviceId, device.serviceName),
    deviceText: device.deviceText,
    description: device.input.description || 'Chưa có mô tả',
    price: device.price,
    photos: device.photos,
  }));
  if (selectedServiceId.value && !editingSavedDeviceKey.value) devices.push({
    key: 'current', savedKey: null,
    serviceName: selectedService.value?.name ?? 'Thiết bị',
    artworkUrl: serviceArtworkUrlById(selectedServiceId.value, selectedService.value?.name),
    deviceText: deviceSummaryText.value,
    description: description.value.trim() || 'Chưa có mô tả',
    price: summaryPrice.value,
    photos: uploadedPhotos.value,
  });
  return devices;
});

/**
 * A survey job needs a few words; a firm-priced job may go without. Same rule as
 * POST /bookings and /visit-groups: a Catalog V2 service is firm only once the
 * server confirmed the tier being sent (a one-tier list price such as 449k is
 * not enough while the scope is unconfirmed); a legacy service only in fixed mode.
 */
const descriptionRequired = computed(() => {
  if (!selectedService.value) return true;
  if (isCatalogV2Selection.value) return !(catalogPricingConfirmed.value && selectedVariantCode.value);
  return !(isFixedPrice.value && selectedFixedPrice.value !== null);
});

const scheduleSummaryText = computed(() => (
  bookingMode.value === 'urgent' || selectedSession.value ? formattedScheduleDisplay.value : null
));

function addressLine(address: UserAddress): string {
  return [tidyAddressText(address.line1), address.district, address.province].filter(Boolean).join(', ');
}

const formatMoney = (amount: number) => formatCurrencyVND(amount);

const stepItems = computed(() =>
  isAiFlow
    ? [
        { id: 1, label: 'Mô tả sự cố' },
        { id: 3, label: 'Trò chuyện với AI' },
        { id: 2, label: 'Địa chỉ & Giờ' },
        { id: 4, label: 'Xác nhận' },
      ]
    : [
        { id: 1, label: isFixedPrice.value ? 'Dịch vụ & Số lượng' : 'Dịch vụ & Mô tả' },
        { id: 2, label: 'Địa chỉ & Giờ' },
        { id: 4, label: 'Xác nhận' },
      ],
);
const stepIndex = computed(() => stepItems.value.findIndex((item) => item.id === step.value));

/**
 * The assistant conversation this booking continues, when the customer came
 * from the assistant. Step 3 adds to the same conversation, and the booking
 * sends it so the technician starts with a summary of what was said.
 */
const SESSION_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const aiSessionFromChat = (() => {
  if (!isAiFlow) return null;
  const raw = typeof route.query.aiSession === 'string' ? route.query.aiSession : '';
  return SESSION_PATTERN.test(raw) ? raw : null;
})();

/**
 * Step 3 is a conversation, not a single answer: the assistant may ask back
 * (its knowledge base works through a checklist), and the customer answers,
 * asks something else, adds photos or asks for another service before going
 * on. AI failure never blocks the booking; the customer can always continue.
 */
// Arriving from the assistant, step 3 continues that very conversation: same
// thread on screen, nothing repeated to the AI. Otherwise it starts its own.
const sharedConversation = useSharedAiConversation();
const continuesAssistant =
  !!aiSessionFromChat &&
  sharedConversation.sessionId.value === aiSessionFromChat &&
  sharedConversation.turnCount.value > 0;
const aiConversation = continuesAssistant ? sharedConversation : useAiConversation({ sessionId: aiSessionFromChat });
const aiSessionId = computed(() => {
  if (!isAiFlow) return null;
  const id = aiConversation.sessionId.value;
  return id && SESSION_PATTERN.test(id) ? id : null;
});
const aiSuggested = computed(() => aiConversation.pinnedService.value);
/**
 * What the technician will read as "Tình trạng": in the AI flow, everything the
 * customer told the assistant without the turns' "sai rồi" (customerWords), not
 * only the first message typed in step 1, which may be the symptom the customer
 * later turned down (BUG 23, 12/11/2026). The confirm step shows exactly what is sent.
 */
const bookingDescription = computed(() =>
  isAiFlow ? (aiConversation.customerWords() || description.value).trim() : description.value.trim(),
);
// The latest reply may only answer a question; the appliance comes from the last one that named it.
const aiRecap = computed(() => {
  if (!aiSessionId.value) return null;
  const last = aiConversation.lastReply.value;
  const device = last?.device ?? [...aiConversation.messages.value].reverse().find((m) => m.reply?.device)?.reply?.device ?? null;
  return bookingRecap(last ? { ...last, device } : null);
});
const aiSuggestsOtherService = computed(
  () => !!aiSuggested.value?.serviceId && aiSuggested.value.serviceId !== selectedServiceId.value,
);
const aiSuggestedServiceExists = computed(() =>
  allServices.value.some((service) => service.id === aiSuggested.value?.serviceId),
);

/**
 * BUG DETECTOR 161: the "Đổi dịch vụ khác" list keeps to the appliance the
 * assistant is talking about (its category), so a TV conversation offers TV
 * services. "Xem tất cả dịch vụ" opens the whole catalog when the customer
 * wants something else.
 */
const aiShowAllServices = ref(false);
const aiFocusCategoryId = computed(() => {
  const suggested = allServices.value.find((service) => service.id === aiSuggested.value?.serviceId);
  return suggested?.categoryId || selectedService.value?.categoryId || null;
});
const aiServiceOptions = computed(() => {
  const categoryId = aiFocusCategoryId.value;
  if (aiShowAllServices.value || !categoryId) return allServices.value;
  const related = allServices.value.filter((service) => service.categoryId === categoryId);
  return related.length ? related : allServices.value;
});
const aiServiceListNarrowed = computed(() => aiServiceOptions.value.length < allServices.value.length);

/** Open the conversation with what the customer already gave: description and photos. */
async function startAiConversation() {
  if (aiConversation.turnCount.value > 0 || aiConversation.isThinking.value) return;
  // The assistant diagnoses from words; photos only go along with them (BRX-064).
  if (!description.value.trim()) return;
  aiOpenedWith = aiStepOneKey();
  void aiConversation.loadHoldingLines();
  const files = uploadedPhotos.value.flatMap((photo) => photo.file ? [photo.file] : []).slice(0, AI_MAX_IMAGES);
  const prepared = files.length ? await prepareForAi(files, 0) : { images: [] };
  aiFormPhotosSent = prepared.images.map((image) => uploadedPhotos.value.find((photo) => photo.file === image.file)?.localId ?? null);
  // These photos are the form's own and are uploaded with it; only the chat's are kept for the booking.
  await aiConversation.sendTurn(description.value.trim(), prepared.images, { keepImagesForBooking: false });
}

/** The form's photos the first message carried, in order, so each can follow its appliance into a visit. */
let aiFormPhotosSent: Array<number | null> = [];

/**
 * PO 29/10/2026: when the assistant advised on two to five appliances, every
 * one of them is booked, each under its own service, not only the first. The
 * chat lists them with the service chosen for each (the customer may change any
 * of them, or keep to one appliance), and "Đặt thợ ngay" takes them all into
 * one visit with the services already chosen.
 */
const aiVisitServiceOverrides = ref<Record<string, string>>({});
const aiBookOneOnly = ref(false);
const aiChosenDevices = computed<AiVisitDevice[]>(() => {
  if (!visitEnabled.value) return [];
  return aiConversation.pinnedDevices.value.slice(0, Math.min(AI_VISIT_DEVICE_LIMIT, visitDeviceLimit.value)).map((device) => {
    const chosen = allServices.value.find((service) => service.id === aiVisitServiceOverrides.value[device.deviceType]);
    return chosen
      ? { ...device, service: { serviceCode: chosen.code, nameVi: chosen.name, serviceId: chosen.id, deviceType: device.deviceType } }
      : device;
  });
});
const aiBooksVisit = computed(() => aiChosenDevices.value.length >= 2 && !aiBookOneOnly.value && !!aiSessionId.value);

function chooseAiDeviceService(deviceType: string, id: string) {
  if (!id) return;
  aiVisitServiceOverrides.value = { ...aiVisitServiceOverrides.value, [deviceType]: id };
}

/** Keep to the first appliance, under the service chosen for it in the list. */
function bookOneAiDevice() {
  aiBookOneOnly.value = true;
  const id = aiChosenDevices.value[0]?.service?.serviceId;
  if (id && id !== selectedServiceId.value && allServices.value.some((service) => service.id === id)) {
    selectServiceById(id, { syncCategoryFilter: true });
  }
}

/** Every appliance into one visit: the booking form saves each with its service and photos. */
function leaveAiStepAsVisit() {
  const id = aiSessionId.value;
  if (!id) return;
  const formUploadIds = aiFormPhotosSent.map((localId) => uploadedPhotos.value.find((photo) => photo.localId === localId)?.uploadId ?? null);
  const photos = photosByAppliance(aiConversation.messages.value, aiConversation.attachments.value, formUploadIds);
  setAiVisitDraft(id, aiChosenDevices.value.map((device) => ({ ...device, photos: photos.get(device.deviceType) ?? [] })));
  void router.push({ name: 'new-booking', query: { visit: 'ai', aiSession: id } });
}

/**
 * PO 18/10/2026: the photos and videos the customer sent in the chat with the
 * assistant go with the booking for the technician (the videos were never
 * shown to the AI). They went up in the background as soon as they were sent;
 * the booking takes those that arrived, and the confirm step says where each
 * one is, with a retry or a way to leave it out, so a weak connection never
 * blocks booking without the customer knowing why.
 */
const chatItems = computed(() => (isAiFlow ? aiConversation.attachments.value : []));
const chatUploads = computed(() =>
  isAiFlow ? aiConversation.uploads.value : { total: 0, done: 0, failed: 0, busy: 0, progress: 1 },
);
/** A booking holds five photos, the form's own first: the chat's beyond that stay out (said on the confirm step). */
const chatPhotoRoom = computed(() => Math.max(0, 5 - uploadedPhotos.value.length));
const chatPhotosLeftOut = computed(() => Math.max(0, chatItems.value.filter((item) => item.kind === 'image').length - chatPhotoRoom.value));
const chatAttachmentSummary = computed(() => {
  const parts: string[] = [];
  const photos = uploadedPhotos.value.length + Math.min(chatPhotoRoom.value, chatItems.value.filter((item) => item.kind === 'image').length);
  const videos = chatItems.value.filter((item) => item.kind === 'video').length;
  if (photos) parts.push(`${photos} ảnh`);
  if (videos) parts.push(`${videos} video`);
  return parts.join(', ');
});

/** A booking holds five photos, the form's own first, and two videos. */
function chatUploadIdsForBooking(): string[] {
  const done = chatItems.value.filter((item) => item.state === 'done' && item.uploadId);
  const images = done.filter((item) => item.kind === 'image').slice(0, chatPhotoRoom.value);
  const videos = done.filter((item) => item.kind === 'video').slice(0, 2);
  return [...images, ...videos].map((item) => item.uploadId as string);
}

/** "Ảnh 2", "Video 1": numbered within their own kind. */
function chatItemLabel(item: (typeof chatItems.value)[number]): string {
  const sameKind = chatItems.value.filter((entry) => entry.kind === item.kind);
  return `${item.kind === 'video' ? 'Video' : 'Ảnh'} ${sameKind.indexOf(item) + 1}`;
}

const chatPercent = (fraction: number) => `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;

/** Where one of the chat's photos or videos is, for the confirm step. */
function chatItemStatus(item: (typeof chatItems.value)[number]): string {
  if (item.state === 'preparing') return `Đang nén ${chatPercent(item.video?.progress ?? 0)}`;
  if (item.state === 'ready') return 'Chờ gửi';
  if (item.state === 'uploading') return item.retrying ? 'Mạng chập chờn, đang gửi lại' : `Đang gửi ${chatPercent(item.progress)}`;
  if (item.state === 'done') return 'Đã gửi';
  return item.error || 'Chưa gửi được';
}

// Anything that failed while the customer was away (signed out, offline) is tried again here.
onMounted(() => {
  if (isAiFlow) aiConversation.retryFailed();
});

/** What step 1 held when the conversation was opened from it. */
let aiOpenedWith: string | null = null;
const aiStepOneKey = () => JSON.stringify([description.value.trim(), uploadedPhotos.value.map((photo) => photo.localId)]);

function forgetAiConversation() {
  aiConversation.startOver();
  aiVisitServiceOverrides.value = {};
  aiBookOneOnly.value = false;
  aiOpenedWith = null;
}

/**
 * A new session is new: nothing from the old one is sent again (PO 08/11).
 * The customer goes back to an empty step 1 and describes the new problem.
 */
function restartAiConversation() {
  forgetAiConversation();
  clearServiceSelection();
  // Clearing marks a customer choice; the new session must again take the service the assistant picks.
  explicitServiceIntent = false;
  for (const photo of [...uploadedPhotos.value]) removePhotoByLocalId(photo.localId);
  description.value = '';
  userModifiedDescription.value = false;
  // PO 08/11: stay in the chat, empty, and wait for the customer to type; nothing is sent.
  aiConversation.messages.value = [{ id: `greeting-${Date.now()}`, sender: 'bot', text: ASSISTANT_GREETING }];
  // Typed in the chat from now on; step 1 has nothing to re-open the conversation with.
  aiOpenedWith = aiStepOneKey();
}

/**
 * In the AI form the assistant chooses the service: its first pick is applied,
 * but only when the customer has not chosen one. A later or late suggestion is
 * a proposal and never overwrites an explicit customer choice.
 */
// BUG DETECTOR 161: also re-run when the catalog arrives after the suggestion,
// otherwise the pick was lost and "Đặt thợ ngay" stayed locked.
watch(
  [() => aiConversation.pinnedService.value, aiSuggestedServiceExists],
  ([suggested]) => {
    if (!isAiFlow || !suggested?.serviceId || selectedServiceId.value || explicitServiceIntent || deepLinkLoading.value || deepLinkError.value) return;
    if (aiSuggestedServiceExists.value) selectServiceById(suggested.serviceId, { syncCategoryFilter: true });
  },
);

/** After the diagnosis, the customer may still pick another service themselves. */
function chooseService(id: string) {
  selectServiceById(id, { syncCategoryFilter: true });
}

/** AI form, step 1 -> the conversation. */
function startAiStep() {
  if (!description.value.trim()) {
    toast.warning('Vui lòng mô tả sơ bộ tình trạng thiết bị để trợ lý phân tích.');
    return;
  }
  // Step 1 was changed after the analysis: the old answer no longer fits, analyse the new words afresh.
  if (aiOpenedWith !== null && aiOpenedWith !== aiStepOneKey() && !aiConversation.isThinking.value) forgetAiConversation();
  step.value = 3;
  void startAiConversation();
}

/** AI form, conversation -> address and time, once a service is chosen. */
function leaveAiStep() {
  if (aiBooksVisit.value) {
    leaveAiStepAsVisit();
    return;
  }
  if (!selectedServiceId.value) {
    toast.warning('Trợ lý chưa chọn được dịch vụ. Anh/chị trả lời thêm hoặc chọn dịch vụ ở bên dưới khung chat.');
    return;
  }
  step.value = 2;
}

/** The assistant suggested another service: book that one instead. */
function useSuggestedService() {
  const wanted = aiSuggested.value?.serviceId;
  if (!wanted) return;
  selectServiceById(wanted, { syncCategoryFilter: true });
}

// ── Selecting the one service ──────────────────────────────────────────────

/**
 * Apply a selection. `syncCategoryFilter` is used for choices that arrive from
 * outside the finder (deep link, AI) so the selected service is visible in
 * context; a card click never moves the filter.
 */
function selectServiceById(id: string, options: { syncCategoryFilter?: boolean; fromLink?: boolean } = {}) {
  if (!options.fromLink) {
    invalidatePendingLink();
    explicitServiceIntent = true;
  }
  const fromCatalog = allServices.value.find((service) => service.id === id);
  const fromLink = hydratedService.value?.id === id ? hydratedService.value : null;
  const service: ServiceItem | null = fromCatalog ?? fromLink;
  if (selectedServiceId.value !== id) resetCatalogV2Pricing();
  selectedServiceId.value = id;
  deepLinkError.value = null;
  if (!service) return;
  if (options.syncCategoryFilter) {
    const categoryId = service.categoryId || '';
    if (categoryId && categories.value.some((cat) => cat.id === categoryId)) {
      selectedCategoryId.value = categoryId;
      searchQuery.value = '';
    }
  }
}

/** The service list folds into one line once something is chosen (PO 20/10/2026). */
const pickerOpen = ref(false);
/** The note for the technician stays one link until the customer wants it. */
const noteOpen = ref(false);

/** A card click: an explicit customer choice outruns any pending link lookup. */
async function onServiceSelected(id: string) {
  selectServiceById(id);
  pickerOpen.value = false;
  await nextTick();
  if (!isAiFlow && !isPageDisposed.value && step.value === 1 && selectedServiceId.value === id
    && window.matchMedia('(max-width: 1099px)').matches) {
    scrollToRequirements();
  }
}

function invalidatePendingLink() {
  linkRequestToken += 1;
  initialLinkPending = false;
  deepLinkLoading.value = false;
}

/** "Bỏ chọn" in the folded line: nothing chosen, so the list comes back. */
function clearAndOpenPicker() {
  clearServiceSelection();
  pickerOpen.value = true;
}

function clearServiceSelection() {
  invalidatePendingLink();
  explicitServiceIntent = true;
  resetCatalogV2Pricing();
  selectedServiceId.value = null;
  hydratedService.value = null;
  deepLinkError.value = null;
  if (!userModifiedDescription.value) description.value = '';
}

async function revealSelectedService() {
  selectedCategoryId.value = '';
  searchQuery.value = '';
  await nextTick();
  servicesExpanded.value = true;
  await nextTick();
  if (isPageDisposed.value || step.value !== 1) return;
  const selectedRow = finderRef.value?.querySelector<HTMLElement>('[data-testid="booking-service-card"][aria-pressed="true"]');
  const target = selectedRow ?? finderRef.value?.parentElement?.querySelector<HTMLElement>('[data-testid="selected-service-recap"]');
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
}

async function changeService() {
  pickerOpen.value = true;
  await nextTick();
  const search = finderRef.value?.querySelector<HTMLInputElement>('[data-testid="booking-service-search"]');
  search?.focus({ preventScroll: true });
  search?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
}

/** Category chips and the price chips are filters only — never a selection. */
function onCategoryFilterChange(id: string) {
  selectedCategoryId.value = id;
}

// ── Service details dialog ─────────────────────────────────────────────────
// `Chi tiết` on a card opens the full description of that service; opening it
// never changes the selection. Only the dialog's explicit confirm button picks
// the service, exactly like a card click does.
const detailsServiceId = ref<string | null>(null);
const detailsService = computed(() => findServiceById(detailsServiceId.value));
const detailsCategoryName = computed(() => categoryNameOf(detailsService.value));
const isDetailsSelected = computed(() => !!detailsServiceId.value && detailsServiceId.value === selectedServiceId.value);

function openServiceDetails(id: string) {
  detailsServiceId.value = id;
}

function closeServiceDetails() {
  detailsServiceId.value = null;
}

/** An explicit choice from inside the dialog: same path as a card click. */
function chooseServiceFromDetails(id: string) {
  closeServiceDetails();
  onServiceSelected(id);
}

// ── Smart step-1 dock ──────────────────────────────────────────────────────
// While the customer scrolls the finder, the Previous/Next dock floats over the
// page; as soon as the real footer is on screen, the dock leaves and the footer
// becomes the one action set again. Without an observer there is no dock at
// all, and the footer is always there.
const stepFooterRef = ref<HTMLElement | null>(null);
const showStepDock = ref(false);
let stepFooterObserver: IntersectionObserver | null = null;

function armStepFooterObserver() {
  stepFooterObserver?.disconnect();
  stepFooterObserver = null;
  showStepDock.value = false;
  const target = stepFooterRef.value;
  if (!target || typeof IntersectionObserver === 'undefined') return;
  stepFooterObserver = new IntersectionObserver((entries) => {
    const entry = entries.find((item) => item.target === stepFooterRef.value);
    if (!entry) return;
    // Only a footer that is below the viewport calls for the dock: it is the
    // scrolled-away case, never a second action set next to the real one.
    showStepDock.value = entry.intersectionRatio < 1 && entry.boundingClientRect.top > 0;
  }, { threshold: [0, 1] });
  stepFooterObserver.observe(target);
}

watch(stepFooterRef, () => armStepFooterObserver());

// Move focus with the action, only when the customer was already using it.
watch(showStepDock, async (show) => {
  const active = document.activeElement as HTMLElement | null;
  const source = show ? stepFooterRef.value : document.querySelector('[data-testid="booking-step-dock"]');
  if (!active || !source?.contains(active)) return;
  const action = active.dataset.testid?.endsWith('next') ? 'next' : 'back';
  await nextTick();
  if (isPageDisposed.value || step.value !== 1) return;
  const target = show
    ? document.querySelector<HTMLElement>(`[data-testid="booking-step-dock-${action}"]`)
    : stepFooterRef.value?.querySelector<HTMLElement>(`[data-testid="step1-${action}"]`);
  target?.focus({ preventScroll: true });
}, { flush: 'pre' });

watch(step, (next) => {
  if (next === 1) return;
  detailsServiceId.value = null;
  showStepDock.value = false;
});

/** What the dock tells the customer about the decision still ahead. */
// Only the assistant form keeps the floating dock; the hand-picked form has its summary bar.
const dockHint = computed(() => (
  description.value.trim() ? 'Trợ lý sẽ phân tích mô tả của bạn' : 'Mô tả sự cố để trợ lý phân tích'
));

// ── Mobile shortcut to the real request form ───────────────────────────────
const requirementsRef = ref<HTMLElement | null>(null);
const finderRef = ref<HTMLElement | null>(null);

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Only an explicit mobile service choice guides the customer to device facts. */
function scrollToRequirements() {
  const target = requirementsRef.value;
  if (!target || typeof target.scrollIntoView !== 'function') return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
}

function resetServiceFilters() {
  selectedCategoryId.value = '';
  searchQuery.value = '';
}

function setQuantity(value: number) {
  if (visitGrouping.value) return;
  // Inside a visit every unit is a device, and a visit takes at most five.
  const max = extraDevices.value.length ? visitDeviceLimit.value - extraDevices.value.length : 99;
  quantity.value = Math.max(1, Math.min(max, Math.round(value)));
}

function startVisitGrouping() {
  visitGrouping.value = true;
  quantity.value = 1;
  void nextTick(() => {
    const target = selectedServiceId.value ? requirementsRef.value : finderRef.value;
    target?.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  });
}

function copyPhotoDrafts(photos: BookingPhotoDraft[]): BookingPhotoDraft[] {
  return photos.map((photo) => ({ ...photo }));
}

function captureActiveDeviceDraft(): ActiveDeviceDraft {
  return {
    serviceId: selectedServiceId.value,
    hydratedService: hydratedService.value,
    deepLinkError: deepLinkError.value,
    description: description.value,
    userModifiedDescription: userModifiedDescription.value,
    deviceAttributes: { ...deviceAttributes.value },
    selectedVariantCode: selectedVariantCode.value,
    catalogPricingPreview: catalogPricingPreview.value,
    uploadedPhotos: copyPhotoDrafts(uploadedPhotos.value),
    quantity: quantity.value,
    pickerOpen: pickerOpen.value,
    selectedCategoryId: selectedCategoryId.value,
    searchQuery: searchQuery.value,
    servicesExpanded: servicesExpanded.value,
  };
}

function restoreActiveDeviceDraft(draft: ActiveDeviceDraft) {
  selectedServiceId.value = draft.serviceId;
  hydratedService.value = draft.hydratedService;
  deepLinkError.value = draft.deepLinkError;
  description.value = draft.description;
  userModifiedDescription.value = draft.userModifiedDescription;
  deviceAttributes.value = { ...draft.deviceAttributes };
  selectedVariantCode.value = draft.selectedVariantCode;
  catalogPricingPreview.value = draft.catalogPricingPreview;
  uploadedPhotos.value = copyPhotoDrafts(draft.uploadedPhotos);
  quantity.value = draft.quantity;
  pickerOpen.value = draft.pickerOpen;
  selectedCategoryId.value = draft.selectedCategoryId;
  searchQuery.value = draft.searchQuery;
  servicesExpanded.value = draft.servicesExpanded;
  devicePricingRevision.value += 1;
}

function visitDevicePhotoUrls(device: SavedVisitDevice): Set<string> {
  return new Set(device.photos.map((photo) => photo.previewUrl));
}

function photoUploadIdsAreUnique(input: VisitDeviceInput, replacingKey: string | null = null): boolean {
  const currentIds = input.photoUploadIds ?? [];
  if (new Set(currentIds).size !== currentIds.length) return false;
  const savedIds = new Set(extraDevices.value
    .filter((device) => device.key !== replacingKey)
    .flatMap((device) => device.input.photoUploadIds ?? []));
  return currentIds.every((id) => !savedIds.has(id));
}

function editSavedDevice(key: string) {
  if (editingSavedDeviceKey.value) return;
  const device = extraDevices.value.find((item) => item.key === key);
  if (!device || !findServiceById(device.input.serviceId)) {
    toast.warning('Dịch vụ đã lưu không còn trong danh mục. Hãy chọn dịch vụ đang được cung cấp.');
    return;
  }

  savedDeviceEditorBackup.value = captureActiveDeviceDraft();
  step.value = 1;
  editingSavedDeviceKey.value = key;
  selectServiceById(device.input.serviceId, { syncCategoryFilter: true });
  description.value = device.input.description ?? '';
  userModifiedDescription.value = !!device.input.description;
  deviceAttributes.value = { ...(device.input.deviceAttributes ?? {}) };
  selectedVariantCode.value = device.input.selectedVariantCode ?? null;
  catalogPricingPreview.value = null;
  uploadedPhotos.value = copyPhotoDrafts(device.photos);
  quantity.value = 1;
  pickerOpen.value = false;
  devicePricingRevision.value += 1;
}

function cancelSavedDeviceEdit() {
  if (!editingSavedDeviceKey.value) return;
  const device = extraDevices.value.find((item) => item.key === editingSavedDeviceKey.value);
  const originalUrls = device ? visitDevicePhotoUrls(device) : new Set<string>();
  for (const photo of uploadedPhotos.value) {
    if (!originalUrls.has(photo.previewUrl)) revokePhotoPreviewUrl(photo.previewUrl);
  }
  const backup = savedDeviceEditorBackup.value;
  editingSavedDeviceKey.value = null;
  savedDeviceEditorBackup.value = null;
  if (backup) restoreActiveDeviceDraft(backup);
}

function discardRecentlyRemovedDevice() {
  const removed = recentlyRemovedDevice.value;
  recentlyRemovedDevice.value = null;
  if (removed) {
    for (const photo of removed.device.photos) revokePhotoPreviewUrl(photo.previewUrl);
  }
}

function undoRemoveExtraDevice() {
  const removed = recentlyRemovedDevice.value;
  if (!removed) return;
  extraDevices.value.splice(Math.min(removed.index, extraDevices.value.length), 0, removed.device);
  recentlyRemovedDevice.value = null;
}

function restoreOnlySavedDeviceAsSingleBooking() {
  if (extraDevices.value.length !== 1 || selectedServiceId.value || editingSavedDeviceKey.value) return false;
  const [device] = extraDevices.value;
  if (!findServiceById(device.input.serviceId)) return false;
  extraDevices.value = [];
  visitGrouping.value = false;
  selectServiceById(device.input.serviceId, { syncCategoryFilter: true });
  description.value = device.input.description ?? '';
  userModifiedDescription.value = !!device.input.description;
  deviceAttributes.value = { ...(device.input.deviceAttributes ?? {}) };
  selectedVariantCode.value = device.input.selectedVariantCode ?? null;
  catalogPricingPreview.value = null;
  uploadedPhotos.value = copyPhotoDrafts(device.photos);
  quantity.value = 1;
  pickerOpen.value = false;
  devicePricingRevision.value += 1;
  return true;
}

async function openSingleDeviceSwitch() {
  if (loading.value || uploadingPhoto.value) return;
  singleDeviceKey.value = editingSavedDeviceKey.value ?? (selectedServiceId.value ? 'current' : extraDevices.value[0]?.key ?? 'current');
  singleSwitchOpen.value = true;
  await nextTick();
  document.querySelector<HTMLInputElement>('[name="visit-single-device"]:checked')?.focus();
}

async function cancelSingleDeviceSwitch() {
  singleSwitchOpen.value = false;
  await nextTick();
  document.querySelector<HTMLButtonElement>('[data-testid="visit-switch-single"]')?.focus();
}

function confirmSingleDeviceSwitch() {
  if (!singleSwitchOpen.value || loading.value || uploadingPhoto.value) return;
  const keepEditor = singleDeviceKey.value === 'current' || singleDeviceKey.value === editingSavedDeviceKey.value;
  const device = extraDevices.value.find((item) => item.key === singleDeviceKey.value);
  if (!keepEditor && (!device || !findServiceById(device.input.serviceId))) {
    toast.warning('Dịch vụ đã lưu không còn khả dụng. Hãy chọn thiết bị khác.');
    return;
  }
  const retainedDraft = keepEditor ? captureActiveDeviceDraft() : null;
  const previousPhotos = [
    ...uploadedPhotos.value,
    ...extraDevices.value.flatMap((item) => item.photos),
    ...(savedDeviceEditorBackup.value?.uploadedPhotos ?? []),
    ...(recentlyRemovedDevice.value?.device.photos ?? []),
  ];
  if (device && !keepEditor) {
    selectServiceById(device.input.serviceId, { syncCategoryFilter: true });
    description.value = device.input.description ?? '';
    userModifiedDescription.value = !!device.input.description;
    deviceAttributes.value = { ...(device.input.deviceAttributes ?? {}) };
    selectedVariantCode.value = device.input.selectedVariantCode ?? null;
    catalogPricingPreview.value = null;
    uploadedPhotos.value = copyPhotoDrafts(device.photos);
    pickerOpen.value = false;
    devicePricingRevision.value += 1;
  } else if (retainedDraft) {
    restoreActiveDeviceDraft(retainedDraft);
  }
  extraDevices.value = [];
  editingSavedDeviceKey.value = null;
  savedDeviceEditorBackup.value = null;
  recentlyRemovedDevice.value = null;
  visitGrouping.value = false;
  quantity.value = 1;
  singleSwitchOpen.value = false;
  consultationOpen.value = false;
  const retainedUrls = new Set(uploadedPhotos.value.map((photo) => photo.previewUrl));
  for (const photo of previousPhotos) {
    if (!retainedUrls.has(photo.previewUrl)) revokePhotoPreviewUrl(photo.previewUrl);
  }
  step.value = 1;
  void nextTick(scrollToRequirements);
}

// ── Deep link: ?serviceId= hydrates the exact service, never a fallback ───
const DEEP_LINK_ERROR_MESSAGE = 'Dịch vụ trong liên kết không còn khả dụng. Bạn vui lòng chọn một dịch vụ bên dưới.';

function readServiceIdFromQuery(): string {
  const raw = route.query.serviceId;
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * A valid `?serviceId=` selects exactly that service. When the loaded catalog
 * does not contain it, the service is read by id independently of the list.
 * A stale reply (a previous id, or after an explicit choice) is dropped.
 */
async function hydrateServiceFromLink(rawId?: string) {
  if (assisted) return; // The service comes from the draft, never from the address bar.
  const id = (rawId ?? readServiceIdFromQuery()).trim();
  invalidatePendingLink();
  const token = linkRequestToken;
  explicitServiceIntent = false;
  selectedServiceId.value = null;
  hydratedService.value = null;
  deepLinkError.value = null;
  if (!userModifiedDescription.value) description.value = '';
  if (step.value === 2 || step.value === 4) step.value = isAiFlow ? 3 : 1;
  if (!id) return;

  const inCatalog = allServices.value.find((service) => service.id === id);
  if (inCatalog) {
    if (inCatalog.isActive === false) {
      deepLinkError.value = DEEP_LINK_ERROR_MESSAGE;
      return;
    }
    selectServiceById(id, { syncCategoryFilter: true, fromLink: true });
    return;
  }

  deepLinkLoading.value = true;
  try {
    const service = await catalogApi.getService(id);
    if (token !== linkRequestToken || isPageDisposed.value) return;
    if (!service || service.id !== id || service.isActive === false) {
      deepLinkError.value = DEEP_LINK_ERROR_MESSAGE;
      return;
    }
    hydratedService.value = service;
    selectServiceById(id, { syncCategoryFilter: true, fromLink: true });
  } catch {
    if (token !== linkRequestToken || isPageDisposed.value) return;
    hydratedService.value = null;
    deepLinkError.value = DEEP_LINK_ERROR_MESSAGE;
  } finally {
    if (token === linkRequestToken && !isPageDisposed.value) deepLinkLoading.value = false;
  }
}

watch(
  () => route.query.serviceId,
  (next, prev) => {
    const nextId = typeof next === 'string' ? next : '';
    const prevId = typeof prev === 'string' ? prev : '';
    if (nextId === prevId) return;
    void hydrateServiceFromLink(nextId);
  },
  { flush: 'sync' },
);

// ── Catalog and addresses: independent loads with their own retry ─────────
const reference = useReferenceData();
const catalogLoading = ref(true);
const catalogLoadFailed = ref(false);
const addressesLoading = ref(true);
const addressesLoadFailed = ref(false);
const queryFiltersApplied = ref(false);
let catalogRequestId = 0;

/** Optional ?q=/?category= links only fill the filters; they never select a service. */
function applyIncomingQueryFilters(cats: ServiceCategory[]) {
  if (queryFiltersApplied.value) return;
  queryFiltersApplied.value = true;
  const query = typeof route.query.q === 'string' ? route.query.q.trim() : '';
  if (query) searchQuery.value = query;
  const category = typeof route.query.category === 'string' ? route.query.category.trim() : '';
  if (category) {
    const match = cats.find((cat) => cat.id === category || cat.slug === category || cat.code === category);
    if (match) selectedCategoryId.value = match.id;
  }
}

/** What the customer already told the assistant is their description and counts as typed. */
function applyIncomingDescription() {
  const fromChat = typeof route.query.desc === 'string' ? route.query.desc.trim().slice(0, 1000) : '';
  if (fromChat) {
    description.value = fromChat;
    userModifiedDescription.value = true;
  }
}

/** From the floating assistant: diagnosis done, so the customer goes straight to address and time. */
function maybeJumpToSchedule() {
  if (isAiFlow && continuesAssistant && selectedServiceId.value && description.value.trim()) step.value = 2;
}

async function loadCategories() {
  const requestId = ++catalogRequestId;
  const intent = linkRequestToken;
  catalogLoading.value = true;
  catalogLoadFailed.value = false;
  try {
    const cats = await reference(queryKeys.reference.categories({ activeOnly: true }), () => catalogApi.getCategories(true));
    if (isPageDisposed.value || requestId !== catalogRequestId) return;
    categories.value = cats;
    applyIncomingQueryFilters(cats);
    if (initialLinkPending && intent === linkRequestToken) {
      await hydrateServiceFromLink();
      if (requestId === catalogRequestId && !isPageDisposed.value) maybeJumpToSchedule();
    }
  } catch {
    if (!isPageDisposed.value && requestId === catalogRequestId) catalogLoadFailed.value = true;
  } finally {
    if (!isPageDisposed.value && requestId === catalogRequestId) catalogLoading.value = false;
  }
}

async function loadAddresses() {
  addressesLoading.value = true;
  addressesLoadFailed.value = false;
  try {
    const loaded = await profileApi.getAddresses();
    if (isPageDisposed.value) return;
    addresses.value = loaded;
    // Retry keeps the customer's choice when that address still exists.
    if (!loaded.some((address) => address.id === selectedAddressId.value)) {
      // The address of a FixHome draft is never swapped for another one without the customer choosing it.
      const preferred = assisted ? undefined : loaded.find((address) => address.isDefault) ?? loaded[0];
      selectedAddressId.value = preferred?.id ?? '';
    }
  } catch {
    if (!isPageDisposed.value) addressesLoadFailed.value = true;
  } finally {
    if (!isPageDisposed.value) addressesLoading.value = false;
  }
}

function hasBookingInput(): boolean {
  return !!(selectedServiceId.value || description.value.trim() || extraDevices.value.length
    || (selectedAddressId.value && selectedAddress.value?.isDefault === false) || customerNote.value.trim() || uploadedPhotos.value.length
    || selectedSession.value || bookingMode.value === 'urgent');
}

function asSafeDraftItem(input: VisitDeviceInput | null, active = false): SafeDraftItem {
  const photos = active ? uploadedPhotos.value : [];
  const photoUploadIds = input?.photoUploadIds ?? photos.flatMap((photo) => photo.uploadId ? [photo.uploadId] : []);
  return {
    ...(input?.serviceId ? { serviceId: input.serviceId } : selectedServiceId.value ? { serviceId: selectedServiceId.value } : {}),
    ...(input?.deviceLabel ? { deviceLabel: input.deviceLabel } : {}),
    ...((input?.description ?? (active ? description.value : '')).trim() ? { description: (input?.description ?? description.value).trim() } : {}),
    ...(input?.deviceAttributes && Object.keys(input.deviceAttributes).length
      ? { deviceAttributes: { ...input.deviceAttributes } }
      : active && Object.keys(deviceAttributes.value).length ? { deviceAttributes: { ...deviceAttributes.value } } : {}),
    ...(input?.selectedVariantCode
      ? { selectedVariantCode: input.selectedVariantCode }
      : active && selectedVariantCode.value ? { selectedVariantCode: selectedVariantCode.value } : {}),
    ...(photoUploadIds.length ? { photoUploadIds: [...photoUploadIds] } : {}),
  };
}

function buildSafeDraftSnapshot(): SafeDraftSnapshot {
  const saved = visitGrouping.value ? [...extraDevices.value] : [];
  const items = saved.map((device) => asSafeDraftItem(device.input));
  const hasActiveInput = !!(selectedServiceId.value || description.value.trim() || uploadedPhotos.value.length
    || Object.keys(deviceAttributes.value).length || selectedVariantCode.value);
  if (hasActiveInput) items.push(asSafeDraftItem(null, true));
  const snapshot: SafeDraftSnapshot = {
    urgency,
    kind: visitGrouping.value ? 'visit_group' : 'booking',
    savedDeviceCount: saved.length,
    ...(items.length ? { items } : {}),
    ...(selectedAddressId.value ? { addressId: selectedAddressId.value } : {}),
    ...(customerNote.value.trim() ? { customerNote: customerNote.value.trim() } : {}),
    ...(bookingMode.value === 'urgent'
      ? { mode: 'urgent' as const }
      : selectedSession.value ? { mode: 'scheduled' as const, date: selectedSession.value.date, slot: selectedSession.value.slot } : {}),
    ...(visitGrouping.value ? {} : { quantity: quantity.value }),
    ...(step.value === 1 || step.value === 2 || step.value === 4 ? { step: step.value } : { step: 1 }),
  };
  return snapshot;
}

async function loadCurrentBookingDraft() {
  try {
    const draft = await bookingDraftsApi.current();
    if (isPageDisposed.value) return;
    const valid = isBookingDraft(draft) ? draft : null;
    currentBookingDraft.value = valid;
    draftPromptVisible.value = !!valid;
    if (valid && route.query.resumeDraft === '1' && !hasBookingInput()) {
      await resumeBookingDraft();
    }
  } catch {
    draftNotice.value = 'Chưa tải được bản nháp đã lưu. Bạn vẫn có thể đặt lịch như bình thường.';
  }
}

function uuidForDraftSubmit(): string {
  return crypto.randomUUID();
}

async function saveBookingDraft() {
  if (draftBusy.value || loading.value || uploadingPhoto.value || pendingDraftSubmit.value) return;
  if (editingSavedDeviceKey.value) {
    toast.warning('Hãy lưu hoặc hủy sửa thiết bị trước khi lưu bản nháp.');
    return;
  }
  if (currentBookingDraft.value && !restoredServerDraft.value && hasBookingInput()
    && !window.confirm('Lưu thông tin hiện tại thay cho bản nháp đang có?')) return;
  draftBusy.value = true;
  draftNotice.value = '';
  draftWarning.value = '';
  try {
    const saved = await bookingDraftsApi.save(buildSafeDraftSnapshot(), currentBookingDraft.value?.version ?? null);
    currentBookingDraft.value = saved;
    restoredServerDraft.value = true;
    draftPromptVisible.value = false;
    toast.success(`Đã lưu bản nháp. Bản nháp hết hạn ${formatDraftExpiry(saved.expiresAt)}.`);
  } catch (error: unknown) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    draftNotice.value = status === 409
      ? 'Bản nháp đã được cập nhật ở nơi khác. Hãy tải lại bản nháp trước khi lưu tiếp.'
      : userFacingError(error, 'Chưa lưu được bản nháp. Vui lòng thử lại.');
  } finally {
    draftBusy.value = false;
  }
}

function requestDiscardBookingDraft() {
  if (!currentBookingDraft.value || draftBusy.value || pendingDraftSubmit.value) return;
  confirmDiscardDraftOpen.value = true;
}

async function discardBookingDraft() {
  confirmDiscardDraftOpen.value = false;
  if (!currentBookingDraft.value || draftBusy.value || pendingDraftSubmit.value) return;
  draftBusy.value = true;
  draftNotice.value = '';
  try {
    const result = await bookingDraftsApi.discard();
    if (result.deleted) {
      currentBookingDraft.value = null;
      draftPromptVisible.value = false;
      restoredServerDraft.value = false;
      toast.success('Đã huỷ bản nháp.');
    }
  } catch (error: unknown) {
    draftNotice.value = userFacingError(error, 'Chưa huỷ được bản nháp. Vui lòng thử lại.');
  } finally {
    draftBusy.value = false;
  }
}

async function resumeBookingDraft() {
  const draft = currentBookingDraft.value;
  if (!draft || draftBusy.value) return;
  if (hasBookingInput() && !window.confirm('Tiếp tục từ bản nháp sẽ thay thông tin đang nhập. Bạn muốn tiếp tục?')) return;
  draftBusy.value = true;
  draftWarning.value = '';
  restoredPhotoNotice.value = false;
  try {
    await Promise.all([loadCategories(), loadAddresses()]);
    const snapshot = draft.snapshot;
    const rows = Array.isArray(snapshot.items) ? snapshot.items.slice(0, MAX_VISIT_DEVICE_LIMIT + 1) : [];
    const savedCount = Math.max(0, Math.min(5, Math.trunc(snapshot.savedDeviceCount ?? 0), rows.length));
    const kind = snapshot.kind ?? (savedCount > 0 || rows.length > 1 ? 'visit_group' : 'booking');
    const warnings = new Set<string>();

    const makeVisitDevice = (item: SafeDraftItem, index: number): SavedVisitDevice => {
      const service = item.serviceId ? allServices.value.find((entry) => entry.id === item.serviceId) : undefined;
      if (!service || !isServiceBookable(service)) warnings.add('Một dịch vụ đã lưu không còn khả dụng. Hãy chọn dịch vụ hiện đang được cung cấp.');
      return {
        key: `${visitKey}-restored-${index}`,
        input: {
          ...(item.serviceId ? { serviceId: item.serviceId } : {}),
          ...(item.deviceLabel ? { deviceLabel: item.deviceLabel } : {}),
          ...(item.description ? { description: item.description } : {}),
          ...(item.deviceAttributes ? { deviceAttributes: { ...item.deviceAttributes } } : {}),
          ...(item.selectedVariantCode ? { selectedVariantCode: item.selectedVariantCode } : {}),
        } as VisitDeviceInput,
        serviceName: service?.name ?? item.deviceLabel ?? 'Dịch vụ đã lưu',
        deviceText: null,
        price: { kind: 'none' },
        photos: [],
      };
    };
    extraDevices.value = kind === 'visit_group' ? rows.slice(0, savedCount).map(makeVisitDevice) : [];
    await Promise.all(extraDevices.value.map(async (device) => {
      const serviceId = device.input.serviceId;
      if (!serviceId) {
        warnings.add('Một thiết bị chưa có dịch vụ hợp lệ. Hãy sửa thiết bị trước khi gửi.');
        return;
      }
      try {
        const fresh = await catalogApi.getService(serviceId);
        if (!fresh.isActive) warnings.add('Một dịch vụ đã lưu hiện không còn hoạt động. Hãy sửa thiết bị trước khi gửi.');
        if (/^[A-Z]{2}-\d{2}$/.test(fresh.code)) {
          const preview = await catalogPricingApi.getPreview(serviceId, {
            ...(device.input.deviceAttributes ?? {}),
            ...(device.input.selectedVariantCode ? { selectedVariantCode: device.input.selectedVariantCode } : {}),
          });
          if (device.input.selectedVariantCode && preview.selectedVariant?.variantCode !== device.input.selectedVariantCode) {
            delete device.input.selectedVariantCode;
            warnings.add('Phạm vi giá của một thiết bị đã thay đổi. Hãy sửa thiết bị để xác nhận giá hiện tại.');
          }
        }
      } catch {
        warnings.add('Chưa xác nhận được một dịch vụ hoặc giá hiện tại. Hãy kiểm tra lại trước khi gửi yêu cầu.');
      }
    }));
    const activeItem = kind === 'visit_group' ? rows[savedCount] : rows[0];
    visitGrouping.value = kind === 'visit_group';
    quantity.value = kind === 'booking' ? Math.max(1, Math.min(99, snapshot.quantity ?? 1)) : 1;
    selectedAddressId.value = snapshot.addressId && addresses.value.some((address) => address.id === snapshot.addressId)
      ? snapshot.addressId : '';
    if (snapshot.addressId && !selectedAddressId.value) warnings.add('Địa chỉ đã lưu không còn trong sổ địa chỉ. Hãy chọn địa chỉ hiện có.');
    bookingMode.value = snapshot.mode === 'urgent' ? 'urgent' : 'scheduled';
    selectedSession.value = snapshot.mode === 'scheduled' && snapshot.date && snapshot.slot
      ? { date: snapshot.date, slot: snapshot.slot } : null;
    if (selectedSession.value && !isSessionUpcoming(selectedSession.value.date, selectedSession.value.slot)) {
      warnings.add('Buổi hẹn đã lưu không còn khả dụng. Hãy chọn ngày và buổi mới.');
    }
    customerNote.value = snapshot.customerNote ?? '';
    if (activeItem) {
      const service = activeItem.serviceId ? allServices.value.find((entry) => entry.id === activeItem.serviceId) : undefined;
      selectedServiceId.value = activeItem.serviceId ?? null;
      hydratedService.value = service ?? null;
      description.value = activeItem.description ?? '';
      userModifiedDescription.value = !!description.value;
      deviceAttributes.value = { ...(activeItem.deviceAttributes ?? {}) };
      selectedVariantCode.value = activeItem.selectedVariantCode ?? null;
      catalogPricingPreview.value = null;
      if (activeItem.serviceId) {
        try {
          const fresh = await catalogApi.getService(activeItem.serviceId);
          if (fresh.isActive === false) warnings.add('Dịch vụ đã lưu hiện không còn hoạt động. Hãy chọn dịch vụ khác.');
          hydratedService.value = fresh;
          if (/^[A-Z]{2}-\d{2}$/.test(fresh.code)) {
            const preview = await catalogPricingApi.getPreview(fresh.id, {
              ...deviceAttributes.value,
              ...(selectedVariantCode.value ? { selectedVariantCode: selectedVariantCode.value } : {}),
            });
            if (selectedVariantCode.value && preview.selectedVariant?.variantCode !== selectedVariantCode.value) {
              selectedVariantCode.value = null;
              warnings.add('Phạm vi giá đã thay đổi. Hãy xác nhận lại thông tin và giá hiện tại.');
            }
            catalogPricingPreview.value = preview;
          }
        } catch {
          warnings.add('Chưa xác nhận được dịch vụ hoặc giá hiện tại. Hãy kiểm tra lại trước khi gửi yêu cầu.');
        }
      }
    } else {
      selectedServiceId.value = null;
      hydratedService.value = null;
      description.value = '';
      userModifiedDescription.value = false;
      deviceAttributes.value = {};
      selectedVariantCode.value = null;
      catalogPricingPreview.value = null;
    }
    uploadedPhotos.value = [];
    step.value = snapshot.step === 2 || snapshot.step === 4 ? snapshot.step : 1;
    restoredServerDraft.value = true;
    draftPromptVisible.value = false;
    draftWarning.value = [...warnings].join(' ');
    restoredPhotoNotice.value = true;
  } catch {
    draftNotice.value = 'Chưa thể tiếp tục bản nháp. Thông tin bạn đang nhập vẫn được giữ.';
  } finally {
    draftBusy.value = false;
  }
}

function routeDraftSubmitResult(result: Awaited<ReturnType<typeof bookingDraftsApi.submit>>) {
  if (result.kind === 'booking' && result.bookingId) {
    currentBookingDraft.value = null;
    restoredServerDraft.value = false;
    pendingDraftSubmit.value = null;
    submitOutcomeUnknown.value = false;
    router.push(`/app/bookings/${result.bookingId}/candidates`);
    return true;
  }
  if (result.kind === 'visit_group' && result.visitGroupId) {
    currentBookingDraft.value = null;
    restoredServerDraft.value = false;
    pendingDraftSubmit.value = null;
    submitOutcomeUnknown.value = false;
    router.push(`/app/visits/${result.visitGroupId}`);
    return true;
  }
  return false;
}

async function retrySavedDraftSubmit() {
  const pending = pendingDraftSubmit.value;
  if (!pending || loading.value) return;
  loading.value = true;
  try {
    const result = await bookingDraftsApi.submit(pending.draftId, {
      expectedVersion: pending.expectedVersion,
      operationKey: pending.operationKey,
      request: pending.request,
    });
    if (!routeDraftSubmitResult(result)) {
      submitOutcomeUnknown.value = true;
      draftNotice.value = 'Chưa nhận được kết quả đặt lịch hợp lệ. Bạn có thể kiểm tra lại bằng cùng yêu cầu.';
    }
  } catch (error: unknown) {
    if (isPhoneNotVerified(error)) { // the global notice already tells them
      // Refused, nothing booked: the next submit sends what the form shows then, not this request again.
      pendingDraftSubmit.value = null;
      submitOutcomeUnknown.value = false;
      return;
    }
    if (handleInspectionFeeError(error) || handleGuaranteeError(error)) {
      // The saved request carried the old consent: the next submit builds a new one.
      pendingDraftSubmit.value = null;
      draftNotice.value = '';
      return;
    }
    const pausedMessage = serviceAreaPausedMessage(error);
    if (pausedMessage) {
      pendingDraftSubmit.value = null;
      draftNotice.value = '';
      showAreaPaused(pausedMessage);
      return;
    }
    const quotaCheck = isPendingVisitLimitError(error);
    if (quotaCheck.isLimit) {
      pendingVisitLimitReached.value = true;
      pendingLimitMessage.value = quotaCheck.message;
      pendingDraftSubmit.value = null;
      submitOutcomeUnknown.value = false;
      draftNotice.value = '';
      void saveDraftQuietly();
      await nextTick();
      document.getElementById('pending-limit-banner')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const status = (error as { response?: { status?: number } })?.response?.status;
    if (status === undefined || status === 408 || status >= 500) {
      submitOutcomeUnknown.value = true;
      draftNotice.value = 'Chưa xác nhận được kết quả. Thử lại sẽ dùng đúng bản nháp và yêu cầu đã gửi.';
    } else {
      pendingDraftSubmit.value = null;
      submitOutcomeUnknown.value = false;
      draftNotice.value = status === 409
        ? 'Bản nháp đã thay đổi ở nơi khác. Hãy tải lại bản nháp trước khi gửi.'
        : userFacingError(error, 'Không thể gửi yêu cầu đặt lịch. Vui lòng kiểm tra lại thông tin.');
    }
  } finally {
    loading.value = false;
  }
}

async function submitThroughSavedDraft(request: BookingDraftSubmitRequest) {
  if (!currentBookingDraft.value) return false;
  if (!pendingDraftSubmit.value) {
    const operationKey = uuidForDraftSubmit();
    const immutableRequest: BookingDraftSubmitRequest = request.kind === 'visit_group'
      ? { kind: 'visit_group', data: { ...request.data, idempotencyKey: operationKey } }
      : request;
    pendingDraftSubmit.value = {
      draftId: currentBookingDraft.value.id,
      expectedVersion: currentBookingDraft.value.version,
      operationKey,
      request: immutableRequest,
    };
  }
  loading.value = false;
  await retrySavedDraftSubmit();
  return true;
}

onMounted(() => {
  if (isFailedRepairEntry.value || isInterruptionRebookEntry.value) return;
  if (assisted) {
    void loadCategories();
    void loadAddresses();
    void assisted.load();
    armStepFooterObserver();
    return;
  }
  applyIncomingDescription();
  void loadCategories();
  void loadAddresses();
  if (!isAiFlow && getActivePinia() && useAuthStore().user?.id) void loadCurrentBookingDraft();
  armStepFooterObserver();
  // The AI form needs it too: several appliances the assistant advised on are booked as one visit.
  visitGroupsApi.contact().then((contact) => {
    visitEnabled.value = contact.enabled;
    visitDeviceLimit.value = Number.isInteger(contact.deviceLimit) && contact.deviceLimit >= 1
      && contact.deviceLimit <= MAX_VISIT_DEVICE_LIMIT ? contact.deviceLimit : MAX_VISIT_DEVICE_LIMIT;
    visitHotline.value = contact.hotline;
  }).catch(() => undefined).finally(() => {
    visitContactLoaded.value = true;
  });
});

// The policy is read when the customer reaches the final review, so the amount shown is current.
watch(step, (current) => {
  // A booking FixHome prepared never carries the inspection fee: only its price is read again.
  if (current === 4 && assisted) void priceAssistedDraft();
  else if (current === 4 && !isFailedRepairEntry.value && !isInterruptionRebookEntry.value && !inspectionPolicyLoading.value) void loadInspectionPolicy();
  if (current === 4 && !isFailedRepairEntry.value && !isInterruptionRebookEntry.value) void guarantee.load();
}, { immediate: true });

/** Once the catalogue and the visit switch are known, the assistant's first appliance goes into the editor. */
watch(
  () => [catalogLoading.value, visitContactLoaded.value] as const,
  ([loadingCatalog, contactLoaded]) => {
    if (aiVisitStarted || loadingCatalog || !contactLoaded || !aiVisitQueue.value.length) return;
    aiVisitStarted = true;
    if (visitEnabled.value) {
      startVisitGrouping();
    } else {
      // Several devices in one visit is switched off: book the first one as usual.
      aiVisitQueue.value = aiVisitQueue.value.slice(0, 1);
      aiVisitDevices.value = aiVisitDevices.value.slice(0, 1);
    }
    loadNextAiDevice();
  },
);

/** The next suggested appliance into the editor; one whose service is gone from the catalogue is skipped. */
function loadNextAiDevice(): AiVisitDevice | null {
  while (aiVisitQueue.value.length) {
    const next = aiVisitQueue.value.shift()!;
    const id = next.service?.serviceId;
    if (!id || !findServiceById(id)) {
      toast.warning(`Dịch vụ cho ${next.nameVi.toLowerCase()} hiện chưa đặt được, anh/chị chọn dịch vụ khác giúp em.`);
      continue;
    }
    selectServiceById(id, { syncCategoryFilter: true });
    pickerOpen.value = false;
    const words = (next.descriptionVi ?? '').trim().slice(0, 1000);
    description.value = words;
    userModifiedDescription.value = !!words;
    // Already uploaded in the chat: shown from the chat's copy, sent by upload id.
    uploadedPhotos.value = (next.photos ?? []).slice(0, 5).map((photo) => ({
      localId: nextPhotoLocalId++,
      previewUrl: photo.previewUrl,
      uploadId: photo.uploadId,
      file: null,
    }));
    aiVisitCurrent.value = next;
    return next;
  }
  aiVisitCurrent.value = null;
  return null;
}

/**
 * PO 29/10/2026: the appliances the assistant advised on arrive with their
 * services already chosen. Each is saved into the visit as soon as its price
 * is known, unless the price list asks about the machine (type, size) or
 * something the booking needs is missing: that one stays open for the
 * customer, and the rest follow once it is saved. Every saved one can still be
 * edited or removed before sending.
 */
const aiVisitDecided = new WeakSet<AiVisitDevice>();
watch(
  () => [aiVisitCurrent.value, selectedServiceId.value, isCatalogV2PreviewReady.value, catalogPricingPreview.value] as const,
  ([current, serviceId, ready, preview]) => {
    if (!visitGrouping.value || !current || aiVisitDecided.has(current) || current.service?.serviceId !== serviceId || editingSavedDeviceKey.value) return;
    // A catalogue service waits for its own price.
    if (isCatalogV2Selection.value && preview?.serviceId !== serviceId) return;
    aiVisitDecided.add(current);
    const asksAboutMachine = (preview?.missingAttributes?.length ?? 0) > 0;
    if (!ready || asksAboutMachine || uploadingPhoto.value || (descriptionRequired.value && !description.value.trim())) return;
    addAnotherDevice({ quiet: true });
  },
);

/** The customer books only what is already saved or open; the rest of the suggestion is dropped on purpose. */
function skipRemainingAiDevices() {
  const skipped = new Set(aiVisitQueue.value);
  aiVisitQueue.value = [];
  aiVisitDevices.value = aiVisitDevices.value.filter((device) => !skipped.has(device));
}

/** What the customer calls the device in the editor, when it is the one the assistant suggested. */
const aiDeviceLabel = computed(() => {
  const current = aiVisitCurrent.value;
  return current && current.service?.serviceId === selectedServiceId.value ? current.nameVi : null;
});

onBeforeUnmount(() => {
  setBookingLayoutWidth(false);
  isPageDisposed.value = true;
  isPhotoFlowDisposed.value = true;
  stepFooterObserver?.disconnect();
  stepFooterObserver = null;
  for (const previewUrl of activePhotoPreviewUrls) {
    URL.revokeObjectURL(previewUrl);
  }
  activePhotoPreviewUrls.clear();
  uploadedPhotos.value = [];
});

// ── Photos ─────────────────────────────────────────────────────────────────
const openPhotoPicker = () => {
  if (uploadingPhoto.value) return;
  if (uploadedPhotos.value.length >= 5) {
    toast.warning('Tối đa 5 ảnh thiết bị.');
    return;
  }
  photoInput.value?.click();
};

const handlePhotoFiles = async (files: File[]) => {
  if (files.length === 0 || uploadingPhoto.value || isPhotoFlowDisposed.value) return;

  const remaining = 5 - uploadedPhotos.value.length;
  if (remaining <= 0) {
    toast.warning('Tối đa 5 ảnh thiết bị.');
    return;
  }
  if (files.length > remaining) toast.warning('Tối đa 5 ảnh thiết bị.');
  const toUpload = files.slice(0, remaining);

  uploadingPhoto.value = true;
  try {
    // A phone photo is redrawn as a JPEG of at most 2048 px before it goes up (EXIF rotation applied):
    // a 10 MB original becomes a few hundred KB, so it no longer times out on a weak connection and
    // its type always matches what the server checks. All photos are prepared and sent at once.
    const usable: { original: File; file: File }[] = [];
    for (const original of toUpload) {
      if (!looksLikeImage(original)) {
        toast.warning(`"${original.name}" không phải ảnh. Vui lòng chọn ảnh chụp thiết bị.`);
        continue;
      }
      if (original.size > MAX_ORIGINAL_PHOTO_BYTES) {
        toast.warning(`Ảnh "${original.name}" quá lớn (trên 30 MB).`);
        continue;
      }
      usable.push({ original, file: original });
    }
    const normalized = await Promise.all(usable.map(({ original }) => normalizeForUpload(original)));
    const ready: File[] = [];
    usable.forEach(({ original }, i) => {
      const file = normalized[i]
        // Not readable here (e.g. HEIC outside Safari): send it as it is only if the server takes it.
        ?? (ALLOWED_MEDIA_MIME_TYPES.includes(original.type) && original.size <= MAX_MEDIA_SIZE_BYTES ? original : null);
      if (file) ready.push(file);
      else toast.error(`Chưa đọc được ảnh "${original.name}". Vui lòng chọn ảnh JPG hoặc PNG.`);
    });
    if (isPhotoFlowDisposed.value) return;

    const drafts: BookingPhotoDraft[] = ready.map((file) => ({
      localId: nextPhotoLocalId++,
      previewUrl: createPhotoPreviewUrl(file),
      uploadId: null,
      file,
    }));
    uploadedPhotos.value.push(...drafts);
    await Promise.all(drafts.map(async (photo) => {
      const file = photo.file;
      if (!file) return;
      try {
        const uploaded = await mediaApi.uploadBookingPhoto(file);
        if (isPhotoFlowDisposed.value) return;
        const currentPhoto = uploadedPhotos.value.find((item) => item.localId === photo.localId);
        if (currentPhoto) {
          currentPhoto.uploadId = uploaded.uploadId;
          currentPhoto.uploadExpiresAt = bookingPhotoUploadExpiry();
        }
      } catch (err) {
        console.error(`[NewBookingWizardPage] Upload booking photo failed for "${file.name}":`, err);
        const photoStillSelected = removePhotoByLocalId(photo.localId);
        if (!isPhotoFlowDisposed.value && photoStillSelected) {
          toast.error(`Không thể tải ảnh "${file.name}" lên. Vui lòng thử lại.`);
        }
      }
    }));
  } finally {
    if (!isPhotoFlowDisposed.value) uploadingPhoto.value = false;
  }
};

const handlePhotoSelected = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = '';
  await handlePhotoFiles(files);
};

const onPhotoDrop = async (event: DragEvent) => {
  isDraggingPhoto.value = false;
  if (event.dataTransfer?.files) {
    await handlePhotoFiles(Array.from(event.dataTransfer.files));
  }
};

const removePhoto = (idx: number) => {
  const photo = uploadedPhotos.value[idx];
  if (photo) removePhotoByLocalId(photo.localId);
};

/**
 * Symptom suggestions follow the selected service's category, falling back to
 * the active category filter, then to a generic list. Symptom chips never
 * change the filters or the selection.
 */
const symptomCategoryName = computed(() => {
  const service = selectedService.value;
  if (service) {
    const fromCatalog = 'categoryName' in service ? service.categoryName : '';
    if (fromCatalog) return fromCatalog;
    return categories.value.find((cat) => cat.id === service.categoryId)?.name ?? '';
  }
  return categories.value.find((cat) => cat.id === selectedCategoryId.value)?.name ?? '';
});

const categorySymptoms = computed<string[]>(() => {
  const name = symptomCategoryName.value.toLowerCase();
  if (name.includes('lạnh') || name.includes('điều hòa')) {
    return [
      'Máy không mát / kém lạnh',
      'Chảy nước dàn lạnh',
      'Kêu to / rung lắc mạnh',
      'Mùi hôi ẩm mốc',
      'Không nhận điều khiển',
      'Bám tuyết ống đồng',
    ];
  }
  if (name.includes('nước') || name.includes('điện')) {
    return [
      'Rò rỉ lavabo / bồn rửa',
      'Nghẹt cống / thoát sàn chậm',
      'Mất nước / áp lực nước yếu',
      'Chập điện / nhảy aptomat',
      'Hỏng van vòi xịt / vòi sen',
    ];
  }
  if (name.includes('bếp')) {
    return [
      'Bếp từ báo lỗi không nóng',
      'Hút mùi kêu to / hút yếu',
      'Bếp mất nguồn',
      'Rò điện khi chạm vỏ',
      'Nứt mặt kính / kẹt cảm ứng',
    ];
  }
  if (name.includes('cửa') || name.includes('khóa')) {
    return [
      'Khóa vân tay không nhận',
      'Hết pin / mất nguồn khóa',
      'Kẹt chốt / khó đóng mở',
      'Xệ bản lề / kêu cót két',
      'Cần đổi mã số / thẻ từ',
    ];
  }
  return [
    'Thiết bị không lên nguồn',
    'Phát ra tiếng ồn lạ',
    'Cần bảo dưỡng vệ sinh',
    'Hỏng linh kiện / cần thay mới',
  ];
});

/**
 * Symptoms are written into the description as comma-separated parts. Only the
 * first one keeps its capital letter, so every comparison ignores case;
 * comparing case-sensitively let the later chips be appended again and again.
 */
const descriptionParts = () => description.value.split(',').map((part) => part.trim()).filter(Boolean);
const sameSymptom = (a: string, b: string) => a.toLocaleLowerCase('vi') === b.toLocaleLowerCase('vi');

function hasSymptom(symptom: string) {
  return descriptionParts().some((part) => sameSymptom(part, symptom));
}

/** A chip toggles: first click adds the symptom, a second click takes it out. */
function toggleSymptom(symptom: string) {
  userModifiedDescription.value = true;
  if (!description.value.trim()) {
    description.value = symptom;
    return;
  }
  const parts = descriptionParts();
  if (parts.some((part) => sameSymptom(part, symptom))) {
    const rest = parts.filter((part) => !sameSymptom(part, symptom)).join(', ');
    description.value = rest ? rest.charAt(0).toLocaleUpperCase('vi') + rest.slice(1) : '';
    return;
  }
  description.value = `${description.value.trim().replace(/,\s*$/, '')}, ${symptom.toLocaleLowerCase('vi')}`;
}

// ── Moving through the wizard ──────────────────────────────────────────────
function goToStep2() {
  if (step.value !== 1 || singleSwitchOpen.value || loading.value || uploadingPhoto.value) return;
  if (editingSavedDeviceKey.value || canSaveAndNextAi.value) {
    addAnotherDevice();
    return;
  }
  if (canSaveAndContinue.value) {
    const savedCount = extraDevices.value.length;
    addAnotherDevice({ continuing: true });
    if (extraDevices.value.length === savedCount + 1 && !selectedServiceId.value) step.value = 2;
    return;
  }
  if (!selectedServiceId.value && visitGrouping.value && extraDevices.value.length >= 2) {
    step.value = 2;
    return;
  }
  if (onlySavedDeviceFallback.value) restoreOnlySavedDeviceAsSingleBooking();
  if (!requireCatalogV2Preview()) return;
  const service = selectedService.value;
  if (!service || !selectedServiceId.value) {
    toast.warning('Vui lòng chọn một dịch vụ cụ thể.');
    return;
  }
  const mode = normalizePricingMode(service.pricingMode);
  if (mode === null) {
    toast.warning('Dịch vụ này chưa xác định được cách tính giá. Vui lòng chọn dịch vụ khác.');
    return;
  }
  if (mode === 'fixed_price' && fixedPriceValue(service) === null) {
    toast.warning('Dịch vụ này chưa có giá niêm yết. Vui lòng chọn dịch vụ khác.');
    return;
  }
  if (!description.value.trim() && descriptionRequired.value) {
    toast.warning('Vui lòng mô tả sơ bộ tình trạng của thiết bị.');
    document.getElementById('booking-description')?.focus();
    return;
  }
  step.value = 2;
}

async function goToNextStepFrom2() {
  if (!selectedAddressId.value && addresses.value.length > 0) {
    toast.warning('Vui lòng chọn địa chỉ sửa chữa.');
    return;
  }
  sessions.value = upcomingSessions(14);
  const schedule = scheduleForBooking();
  if ('error' in schedule) {
    toast.warning(schedule.error);
    return;
  }
  if (customerNote.value.trim().length > 1000) {
    toast.warning('Ghi chú cho thợ tối đa 1000 ký tự.');
    return;
  }

  step.value = 4;
}

/**
 * The synchronous guard is the first statement: a second click while the first
 * request is in flight can never create a second booking. When no answer came
 * back at all, the outcome is unknown (the server may have committed), so the
 * booking is not posted again and the customer checks their orders first.
 */
/** The device being edited as visit items (one per unit), or null after telling the customer what is missing. */
function currentDeviceInputs(): VisitDeviceInput[] | null {
  if (!visitGrouping.value) {
    toast.warning('Bật đặt nhiều thiết bị trước khi thêm máy vào lượt.');
    return null;
  }
  if (visitDeviceCount.value > visitDeviceLimit.value) {
    toast.warning(`Mỗi lượt chỉ nhận tối đa ${visitDeviceLimit.value} thiết bị. Bỏ bớt một thiết bị để tiếp tục.`);
    return null;
  }
  if (uploadingPhoto.value) {
    toast.warning('Vui lòng chờ ảnh tải lên hoàn tất.');
    return null;
  }
  const photoUploadIds = uploadedPhotos.value.flatMap((photo) => photo.uploadId ? [photo.uploadId] : []);
  if (photoUploadIds.length !== uploadedPhotos.value.length) {
    toast.warning('Không thể xác nhận ảnh. Vui lòng chọn lại ảnh.');
    return null;
  }
  const service = selectedService.value;
  if (!service || !selectedServiceId.value) {
    toast.warning('Vui lòng chọn một dịch vụ cụ thể.');
    return null;
  }
  if (!isServiceBookable(service)) {
    toast.warning('Dịch vụ đã chọn chưa thể đặt. Vui lòng chọn dịch vụ khác.');
    return null;
  }
  if (!requireCatalogV2Preview()) {
    step.value = 1;
    return null;
  }
  const pricingMode = normalizePricingMode(service.pricingMode);
  if (pricingMode === null || (pricingMode === 'fixed_price' && fixedPriceValue(service) === null)) {
    toast.warning('Dịch vụ này chưa xác định được giá. Vui lòng chọn dịch vụ khác.');
    return null;
  }
  if (!description.value.trim() && descriptionRequired.value) {
    toast.warning('Vui lòng mô tả sơ bộ tình trạng của thiết bị.');
    document.getElementById('booking-description')?.focus();
    return null;
  }
  const input: VisitDeviceInput = {
    serviceId: selectedServiceId.value,
    ...(aiDeviceLabel.value ? { deviceLabel: aiDeviceLabel.value } : {}),
    ...(description.value.trim() ? { description: description.value.trim() } : {}),
    ...(photoUploadIds.length ? { photoUploadIds } : {}),
    ...(Object.keys(deviceAttributes.value).length > 0 ? { deviceAttributes: { ...deviceAttributes.value } } : {}),
    ...(selectedVariantCode.value ? { selectedVariantCode: selectedVariantCode.value } : {}),
  };
  return [input];
}

function priceTextOf(price: SummaryPrice): string {
  if (price.kind === 'firm') return formatMoney(price.amount);
  if (price.kind === 'range') return `${formatMoney(price.min)} – ${formatMoney(price.max)}`;
  if (price.kind === 'survey') return price.from ? `Tham khảo ${formatMoney(price.from)} · thợ báo giá tại nhà` : 'Thợ báo giá tại nhà';
  if (price.kind === 'partial') return `${formatMoney(price.confirmedTotal)} đã xác định · ${price.unresolvedCount} máy cần báo giá`;
  return 'Chưa xác định';
}

/** Keep this device in the visit and start the next one with the same address and time. */
function addAnotherDevice(options: { quiet?: boolean; continuing?: boolean } = {}) {
  if (!visitGrouping.value && isFixedPrice.value && quantity.value > 1) {
    toast.warning('Trong lượt sửa, mỗi thiết bị cần có mô tả và ảnh riêng. Hãy giảm số lượng về 1 để thêm thiết bị.');
    step.value = 1;
    return;
  }
  if (!visitGrouping.value) startVisitGrouping();
  const editingKey = editingSavedDeviceKey.value;
  if (!editingKey && extraDevices.value.length >= visitDeviceLimit.value) {
    toast.warning(`Mỗi lượt chỉ nhận tối đa ${visitDeviceLimit.value} thiết bị.`);
    return;
  }
  const inputs = currentDeviceInputs();
  if (!inputs) return;
  const input = inputs[0];
  if (!photoUploadIdsAreUnique(input, editingKey)) {
    toast.warning('Ảnh của mỗi thiết bị phải riêng biệt. Hãy bỏ ảnh bị trùng rồi lưu lại.');
    return;
  }
  const serviceName = selectedService.value?.name ?? 'Thiết bị';
  const deviceText = deviceSummaryText.value;
  const price = { ...summaryPrice.value } as SummaryPrice;
  const photos = copyPhotoDrafts(uploadedPhotos.value);
  if (editingKey) {
    const index = extraDevices.value.findIndex((device) => device.key === editingKey);
    if (index < 0) {
      cancelSavedDeviceEdit();
      toast.warning('Không tìm thấy thiết bị đã lưu.');
      return;
    }
    const previousPhotos = extraDevices.value[index].photos;
    extraDevices.value.splice(index, 1, { key: editingKey, input, serviceName, deviceText, price, photos });
    const backup = savedDeviceEditorBackup.value;
    editingSavedDeviceKey.value = null;
    savedDeviceEditorBackup.value = null;
    const retainedUrls = new Set(photos.map((photo) => photo.previewUrl));
    for (const photo of previousPhotos) {
      if (!retainedUrls.has(photo.previewUrl)) revokePhotoPreviewUrl(photo.previewUrl);
    }
    if (backup) restoreActiveDeviceDraft(backup);
    toast.success('Đã lưu thay đổi cho thiết bị.');
    return;
  }
  extraDevices.value.push({
    key: `${visitKey}-device-${nextVisitDeviceKey++}`,
    input,
    serviceName,
    deviceText,
    price,
    photos,
  });
  clearServiceSelection();
  description.value = '';
  userModifiedDescription.value = false;
  uploadedPhotos.value = [];
  quantity.value = 1;
  step.value = 1;
  aiVisitCurrent.value = null;
  const nextAi = aiVisitQueue.value.length ? loadNextAiDevice() : null;
  if (options.quiet) {
    if (!nextAi) toast.success(`Đã chọn sẵn ${extraDevices.value.length} thiết bị trợ lý đã tư vấn.`);
    return;
  }
  if (nextAi) {
    toast.success(`Đã thêm ${extraDevices.value.length} thiết bị. Kiểm tra tiếp ${nextAi.nameVi.toLowerCase()}.`);
    return;
  }
  toast.success(options.continuing ? `Đã lưu ${extraDevices.value.length} thiết bị.` : extraDevices.value.length === visitDeviceLimit.value
    ? `Đã lưu đủ ${visitDeviceLimit.value} thiết bị.`
    : `Đã thêm ${extraDevices.value.length} thiết bị. Chọn thiết bị tiếp theo.`);
}

function removeExtraDevice(key: string) {
  if (editingSavedDeviceKey.value) return;
  const index = extraDevices.value.findIndex((device) => device.key === key);
  if (index < 0) return;
  discardRecentlyRemovedDevice();
  const [device] = extraDevices.value.splice(index, 1);
  recentlyRemovedDevice.value = { device, index };
}

/** One request for the whole visit; the same key makes a retried submit return the same visit. */
async function submitVisit(current: VisitDeviceInput[]) {
  if (loading.value || submitOutcomeUnknown.value) return;
  if (!visitEnabled.value || !visitGrouping.value || editingSavedDeviceKey.value) {
    toast.warning('Hãy lưu hoặc hủy thay đổi thiết bị trước khi gửi lượt sửa.');
    return;
  }
  const items = [...extraDevices.value.map((device) => device.input), ...current];
  if (items.length < 2 || items.length > visitDeviceLimit.value) {
    toast.warning(items.length === 1
      ? 'Một thiết bị sẽ được gửi như yêu cầu đặt lịch thông thường.'
      : `Lượt sửa cần từ 2 đến ${visitDeviceLimit.value} thiết bị.`);
    return;
  }
  const allPhotoIds = items.flatMap((item) => item.photoUploadIds ?? []);
  if (new Set(allPhotoIds).size !== allPhotoIds.length) {
    toast.warning('Ảnh của mỗi thiết bị phải riêng biệt. Hãy sửa ảnh trùng trước khi gửi.');
    return;
  }
  const schedule = scheduleForBooking();
  if ('error' in schedule) {
    toast.warning(schedule.error);
    sessions.value = upcomingSessions(14);
    step.value = 2;
    return;
  }
  if (!selectedAddressId.value) {
    toast.warning('Vui lòng thêm địa chỉ trước khi đặt lịch.');
    step.value = 2;
    return;
  }
  loading.value = true;
  try {
    const request: CreateVisitDto = {
      addressId: selectedAddressId.value,
      ...schedule,
      ...(customerNote.value.trim() ? { customerNote: customerNote.value.trim() } : {}),
      urgency,
      idempotencyKey: visitKey,
      // The conversation that suggested the visit; the first device keeps its summary for the technician.
      ...(aiVisitSession && aiVisitDevices.value.length ? { aiSessionId: aiVisitSession } : {}),
      ...inspectionConsentPayload(inspectionPolicy.value, showInspectionFee.value, inspectionConsentChecked.value),
      ...guarantee.payload(),
      items,
    };
    if (await submitThroughSavedDraft({ kind: 'visit_group', data: request })) return;
    const visit = await visitGroupsApi.create(request);
    router.push(`/app/visits/${visit.id}`);
  } catch (error: unknown) {
    if (isPhoneNotVerified(error)) { submitOutcomeUnknown.value = false; return; } // the global notice already tells them
    if (handleInspectionFeeError(error) || handleGuaranteeError(error)) return;
    const pausedMessage = serviceAreaPausedMessage(error);
    if (pausedMessage) { showAreaPaused(pausedMessage); return; }
    const quotaCheck = isPendingVisitLimitError(error);
    if (quotaCheck.isLimit) {
      pendingVisitLimitReached.value = true;
      pendingLimitMessage.value = quotaCheck.message;
      submitOutcomeUnknown.value = false;
      void saveDraftQuietly();
      await nextTick();
      document.getElementById('pending-limit-banner')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (isOutcomeUnknown(error)) {
      submitOutcomeUnknown.value = true;
      toast.warning('Chưa xác nhận được kết quả gửi yêu cầu. Vui lòng kiểm tra Đơn của tôi trước khi gửi lại.');
      return;
    }
    toast.warning(userFacingError(error, 'Không thể gửi yêu cầu. Vui lòng thử lại.'));
  } finally {
    loading.value = false;
  }
}

async function openVisitConsultation() {
  consultationOpen.value = true;
  await nextTick();
  const input = document.getElementById('visit-consultation-message');
  input?.focus({ preventScroll: true });
  input?.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
}

async function closeVisitConsultation() {
  consultationOpen.value = false;
  await nextTick();
  document.querySelector<HTMLButtonElement>('[data-testid="visit-consultation-open"]')?.focus();
}

async function sendVisitConsultation() {
  const message = consultationMessage.value.trim() || `Tôi muốn sửa nhiều hơn ${visitDeviceLimit.value} máy. Nhờ Quản lý dịch vụ liên hệ tư vấn.`;
  if (!showVisitSupport.value || message.length > 1000) return;
  if (consultationSubmitting.value || consultationSent.value || consultationOutcomeUnknown.value) return;
  consultationSubmitting.value = true;
  consultationError.value = '';
  try {
    const devices = [...consultationDevices.value];
    await visitGroupsApi.consultation({ message, devices });
    consultationSent.value = true;
    toast.success('Đã gửi yêu cầu hỗ trợ. FixHome sẽ liên hệ với bạn.');
  } catch (error: unknown) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    consultationOutcomeUnknown.value = !status || status >= 500;
    consultationError.value = consultationOutcomeUnknown.value
      ? 'Chưa xác nhận được kết quả gửi hỗ trợ. Yêu cầu có thể đã được ghi nhận; vui lòng chờ FixHome liên hệ hoặc liên hệ FixHome để kiểm tra.'
      : userFacingError(error, 'Chưa gửi được yêu cầu hỗ trợ. Vui lòng thử lại.');
  } finally {
    consultationSubmitting.value = false;
  }
}

/** Uploads again the photos whose upload has expired (current device and saved devices); false when one cannot be. */
async function renewExpiredPhotosBeforeSend(): Promise<boolean> {
  try {
    const current = await renewExpiredBookingPhotos(uploadedPhotos.value, (file) => mediaApi.uploadBookingPhoto(file));
    let missingFile = current.missingFile;
    for (const device of extraDevices.value) {
      const saved = await renewExpiredBookingPhotos(device.photos, (file) => mediaApi.uploadBookingPhoto(file));
      missingFile ||= saved.missingFile;
      if (saved.renamed.size && device.input.photoUploadIds) {
        device.input = { ...device.input, photoUploadIds: device.input.photoUploadIds.map((id) => saved.renamed.get(id) ?? id) };
      }
    }
    if (missingFile) {
      toast.warning('Có ảnh đã tải lên quá 2 giờ và hết hạn. Vui lòng xoá rồi chọn lại ảnh đó.');
      return false;
    }
    return true;
  } catch {
    toast.error('Chưa tải lại được ảnh đã hết hạn. Vui lòng thử lại.');
    return false;
  }
}

// ── A draft FixHome prepared: the same steps, one final confirmation that accepts it ──
async function fillFromAssistedDraft({ booking }: { booking: AssistedBookingData }) {
  const { brand, ...facts } = booking.deviceAttributes ?? {};
  resetCatalogV2Pricing();
  selectedServiceId.value = booking.serviceId;
  deviceAttributes.value = facts;
  assistedBrand.value = brand ?? '';
  selectedVariantCode.value = booking.selectedVariantCode ?? null;
  devicePricingRevision.value += 1;
  quantity.value = booking.quantity ?? 1;
  description.value = booking.description ?? '';
  userModifiedDescription.value = !!description.value;
  customerNote.value = booking.customerNote ?? '';
  bookingMode.value = booking.mode;
  sessions.value = upcomingSessions(14);
  selectedSession.value = booking.mode === 'scheduled' && isSessionUpcoming(booking.date, booking.slot)
    ? { date: booking.date, slot: booking.slot } : null;
  // Read already without it: that address was removed, so another one has to be picked.
  selectedAddressId.value = addressesLoading.value || addressesLoadFailed.value || addresses.value.some((row) => row.id === booking.addressId)
    ? booking.addressId : '';
  step.value = 1;
  if (findServiceById(booking.serviceId)) return;
  try {
    const service = await catalogApi.getService(booking.serviceId);
    if (!isPageDisposed.value && selectedServiceId.value === service.id) hydratedService.value = service;
  } catch {
    if (!isPageDisposed.value && !findServiceById(booking.serviceId)) deepLinkError.value = 'Chưa tải được dịch vụ trong đơn nháp. Tải lại trang, hoặc nhắn FixHome trong cuộc trò chuyện.';
  }
}

/** What the form holds now, as the draft's request; null while something required is missing. */
function assistedRequest(photoUploadIds: string[] = []): AssistedRequest | null {
  const schedule = scheduleForBooking();
  if (!selectedServiceId.value || !selectedAddressId.value || 'error' in schedule) return null;
  const facts: BookingDeviceAttributes = { ...deviceAttributes.value, ...(assistedBrand.value.trim() ? { brand: assistedBrand.value.trim() } : {}) };
  return {
    kind: 'booking',
    data: {
      ...(schedule.mode === 'urgent' ? { mode: 'urgent' } : { mode: 'scheduled', date: schedule.date!, slot: schedule.slot! }),
      serviceId: selectedServiceId.value,
      addressId: selectedAddressId.value,
      ...(quantity.value > 1 ? { quantity: quantity.value } : {}),
      ...(selectedVariantCode.value ? { selectedVariantCode: selectedVariantCode.value } : {}),
      ...(description.value.trim() ? { description: description.value.trim() } : {}),
      ...(customerNote.value.trim() ? { customerNote: customerNote.value.trim() } : {}),
      ...(Object.keys(facts).length ? { deviceAttributes: facts } : {}),
      ...(photoUploadIds.length ? { photoUploadIds } : {}),
    },
  };
}

async function priceAssistedDraft() {
  const request = assistedRequest();
  if (request) await assisted?.price(request);
}

const assistedConfirmLabel = computed(() => {
  if (assisted?.retry.value) return 'Gửi lại';
  return assisted?.changedLines.value ? 'Xác nhận với giá mới' : 'Xác nhận đặt dịch vụ';
});
const assistedBlocksConfirm = computed(() => !!assisted && (!assisted.quote.value || assisted.pricing.value || assisted.problems.value.length > 0));

/** The one final confirmation of a draft: it accepts the draft and never creates a booking beside it. */
async function confirmAssistedDraft() {
  if (!assisted || loading.value || assistedBlocksConfirm.value) return;
  loading.value = true;
  try {
    if (!(await renewExpiredPhotosBeforeSend())) return;
    const photoUploadIds = uploadedPhotos.value.flatMap((photo) => photo.uploadId ? [photo.uploadId] : []);
    if (photoUploadIds.length !== uploadedPhotos.value.length) {
      toast.warning('Không thể xác nhận ảnh. Vui lòng chọn lại ảnh trước khi đặt lịch.');
      return;
    }
    const request = assistedRequest(photoUploadIds);
    if (!request) {
      // The session started, or the address went away, while the customer was reading.
      const schedule = scheduleForBooking();
      toast.warning('error' in schedule ? schedule.error : 'Vui lòng chọn địa chỉ sửa chữa.');
      sessions.value = upcomingSessions(14);
      step.value = 2;
      return;
    }
    const result = await assisted.confirm(request, guarantee.payload());
    if (isPageDisposed.value) return;
    if (result.kind === 'booked') {
      // Back never returns to a draft that was used.
      await router.replace(customerDraftBookingPath(result.receipt) ?? '/app/orders');
      return;
    }
    if (result.kind === 'busy') return;
    const quota = isPendingVisitLimitError(result.error);
    const paused = serviceAreaPausedMessage(result.error);
    if (quota.isLimit) {
      pendingVisitLimitReached.value = true;
      pendingLimitMessage.value = quota.message;
    } else if (paused) {
      showAreaPaused(paused);
    } else if (!isPhoneNotVerified(result.error) && !handleGuaranteeError(result.error)) {
      return;
    }
    // Said by its own notice.
    assisted.error.value = '';
  } finally {
    loading.value = false;
  }
}

async function createAndFindTech() {
  if (guarantee.blocksSubmit.value) return;
  if (assisted) {
    await confirmAssistedDraft();
    return;
  }
  if (inspectionBlocksSubmit.value) {
    toast.warning(inspectionPolicyFailed.value ? 'Chưa tải được phí kiểm tra. Bấm Thử lại rồi gửi yêu cầu.' : 'Vui lòng đọc và đồng ý phí kiểm tra trước khi gửi yêu cầu.');
    return;
  }
  if (editingSavedDeviceKey.value) {
    toast.warning('Lưu hoặc hủy thay đổi thiết bị trước khi gửi yêu cầu.');
    step.value = 1;
    return;
  }
  if (!uploadingPhoto.value && !(await renewExpiredPhotosBeforeSend())) return;
  if (onlySavedDeviceFallback.value) {
    if (!restoreOnlySavedDeviceAsSingleBooking()) {
      toast.warning('Dịch vụ của thiết bị đã lưu không còn khả dụng. Hãy chọn lại dịch vụ.');
      step.value = 1;
      return;
    }
  }
  if (extraDevices.value.length) {
    if (!selectedServiceId.value) {
      if (extraDevices.value.length >= 2) await submitVisit([]);
      else toast.warning('Chọn thêm thiết bị thứ hai hoặc dùng thiết bị đã lưu như một yêu cầu thông thường.');
      return;
    }
    const current = currentDeviceInputs();
    if (current) await submitVisit(current);
    return;
  }
  if (loading.value || submitOutcomeUnknown.value) return;
  if (uploadingPhoto.value) {
    toast.warning('Vui lòng chờ ảnh tải lên hoàn tất trước khi đặt lịch.');
    return;
  }
  const photoUploadIds = uploadedPhotos.value.flatMap((photo) => photo.uploadId ? [photo.uploadId] : []);
  if (photoUploadIds.length !== uploadedPhotos.value.length) {
    toast.warning('Không thể xác nhận ảnh. Vui lòng chọn lại ảnh trước khi đặt lịch.');
    return;
  }

  // The session may have started while the customer was reading the summary.
  const schedule = scheduleForBooking();
  if ('error' in schedule) {
    toast.warning(schedule.error);
    sessions.value = upcomingSessions(14);
    step.value = 2;
    return;
  }

  // Photos and videos from the chat went up in the background; booking only waits for, or skips, what has not.
  if (chatUploads.value.busy > 0) {
    toast.warning('Ảnh, video trong cuộc trò chuyện vẫn đang gửi cho thợ. Chờ một chút, hoặc bấm Bỏ ở mục Gửi kèm cho kỹ thuật viên.');
    return;
  }
  if (chatUploads.value.failed > 0) {
    toast.warning('Có ảnh hoặc video chưa gửi được. Bấm Thử lại, hoặc Bỏ để đặt thợ không kèm.');
    return;
  }
  const chatUploadIds = chatUploadIdsForBooking();

  const service = selectedService.value;
  if (!service || !selectedServiceId.value) {
    toast.warning('Vui lòng chọn một dịch vụ cụ thể.');
    return;
  }
  if (!isServiceBookable(service)) {
    toast.warning('Dịch vụ đã chọn chưa thể đặt. Vui lòng chọn dịch vụ khác.');
    return;
  }
  if (!requireCatalogV2Preview()) {
    step.value = 1;
    return;
  }
  if (!selectedAddressId.value) {
    toast.warning('Vui lòng thêm địa chỉ trước khi đặt lịch.');
    return;
  }

  loading.value = true;
  try {
    const request = {
      serviceId: selectedServiceId.value,
      addressId: selectedAddressId.value,
      // Only the customer's own words; a firm-priced job may go without (PO 21/10/2026).
      description: bookingDescription.value,
      ...schedule,
      ...(customerNote.value.trim() ? { customerNote: customerNote.value.trim() } : {}),
      quantity: isFixedPrice.value ? quantity.value : 1,
      urgency,
      photoUploadIds: [...photoUploadIds, ...chatUploadIds],
      ...(aiSessionId.value ? { aiSessionId: aiSessionId.value } : {}),
      // P012: only customer-reported facts and a server-confirmed variant code
      // ever travel; the booking transaction re-validates both.
      ...(Object.keys(deviceAttributes.value).length > 0 ? { deviceAttributes: { ...deviceAttributes.value } } : {}),
      ...(selectedVariantCode.value ? { selectedVariantCode: selectedVariantCode.value } : {}),
      ...inspectionConsentPayload(inspectionPolicy.value, showInspectionFee.value, inspectionConsentChecked.value),
      ...guarantee.payload(),
    };
    if (await submitThroughSavedDraft({ kind: 'booking', data: request })) return;
    const booking = await bookingsApi.createBooking(request);
    router.push(`/app/bookings/${booking.id}/candidates`);
  } catch (error: unknown) {
    console.error('[NewBookingWizardPage] createBooking failed:', error);
    if (isPhoneNotVerified(error)) { submitOutcomeUnknown.value = false; return; } // the global notice already tells them
    if (handleInspectionFeeError(error) || handleGuaranteeError(error)) return;
    const pausedMessage = serviceAreaPausedMessage(error);
    if (pausedMessage) { showAreaPaused(pausedMessage); return; }
    const quotaCheck = isPendingVisitLimitError(error);
    if (quotaCheck.isLimit) {
      pendingVisitLimitReached.value = true;
      pendingLimitMessage.value = quotaCheck.message;
      submitOutcomeUnknown.value = false;
      void saveDraftQuietly();
      await nextTick();
      document.getElementById('pending-limit-banner')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const errObj = error as {
      response?: { data?: { error?: { message?: string }; message?: string } };
    } | undefined;

    // No HTTP answer: the request may still have reached the server. Freeze
    // the button instead of blindly POSTing a possible duplicate.
    if (isOutcomeUnknown(error)) {
      submitOutcomeUnknown.value = true;
      toast.warning('Chưa xác nhận được kết quả gửi yêu cầu. Vui lòng kiểm tra Đơn của tôi trước khi gửi lại.');
      return;
    }

    const backendMessage =
      errObj?.response?.data?.error?.message ||
      errObj?.response?.data?.message;

    let friendlyMessage = userFacingError(error, 'Không thể tạo yêu cầu đặt thợ. Vui lòng thử lại.');
    if (typeof backendMessage === 'string') {
      if (
        backendMessage.includes('valid future') ||
        backendMessage.includes('khung giờ') ||
        backendMessage.includes('future')
      ) {
        friendlyMessage = 'Khung giờ hẹn đã trôi qua hoặc không hợp lệ. Vui lòng chọn lại thời gian hẹn.';
        step.value = 2;
      } else if (backendMessage.includes('Address and positive integer quantity required')) {
        friendlyMessage = 'Vui lòng kiểm tra lại địa chỉ và số lượng yêu cầu.';
      } else if (backendMessage.includes('suspended')) {
        friendlyMessage = 'Tài khoản của bạn tạm thời bị tạm dừng đặt lịch.';
      }
    }
    toast.warning(friendlyMessage);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <InterruptionRebookForm
    v-if="isInterruptionRebookEntry && !isFailedRepairEntry"
    :key="`${interruptionSourceBookingId}:${interruptionSources?.join(',') ?? ''}`"
    :source-booking-id="interruptionSourceBookingId"
    :source-booking-ids="interruptionSources"
    :customer-id="interruptionCustomerId"
    @created="result => router.push(result.kind === 'booking' ? '/app/bookings/' + result.id + '/candidates' : '/app/visits/' + result.id + '/candidates')"
    @later="router.push('/app')"
  />
  <FailedRepairBookingForm
    v-else-if="isFailedRepairEntry && !isInterruptionRebookEntry"
    :source-booking-ids="failedRepairSources"
    :customer-id="failedRepairCustomerId"
    @created="result => router.push(result.kind === 'booking' ? `/app/bookings/${result.id}/candidates` : `/app/visits/${result.id}/candidates`)"
    @later="router.push('/app')"
  />
  <p v-else-if="isFailedRepairEntry || isInterruptionRebookEntry" role="alert" class="rounded-xl border border-danger-200 bg-danger-50 p-4 text-sm text-danger-800">
    Liên kết đặt lịch không hợp lệ. Hãy mở lại từ chi tiết đơn.
  </p>
  <AssistedBookingIntro v-else-if="assisted && !assistedOpen" :view="assisted.view.value" :draft="assistedDraft" @retry="assisted.load()" />
  <div
    v-else
    class="w-full space-y-5 sm:space-y-6"
    :class="(step === 1 && !isAiFlow) || step === 2 ? (visitSummaryPrice.kind === 'partial' ? 'pb-[calc(12rem_+_env(safe-area-inset-bottom))] lg:pb-24' : 'pb-[calc(8.5rem_+_env(safe-area-inset-bottom))] lg:pb-24') : step === 3 ? 'pb-0' : 'pb-16'"
  >
    <!-- Stepper. On a phone (PO 18/10/2026) four labels do not fit and were cut after the second:
         there it is "Bước 2/4" with the step's name and a progress bar; wider screens show every step. -->
    <div class="bg-white rounded-2xl sm:rounded-full border border-ink-200/90 py-3 sm:py-3.5 px-4 sm:px-8 shadow-[var(--shadow-e1)] animate-slide-up" data-testid="booking-stepper">
      <div class="sm:hidden space-y-2" data-testid="booking-stepper-compact">
        <p class="flex items-baseline justify-between gap-3 text-sm">
          <span class="font-semibold text-ink-900 truncate">{{ stepItems[stepIndex]?.label }}</span>
          <span class="shrink-0 text-xs text-ink-500 font-num">Bước {{ stepIndex + 1 }}/{{ stepItems.length }}</span>
        </p>
        <div class="h-1.5 rounded-full bg-ink-100 overflow-hidden" role="progressbar" :aria-valuenow="stepIndex + 1" aria-valuemin="1" :aria-valuemax="stepItems.length">
          <div class="h-full rounded-full bg-brand-600 transition-[width] duration-300" :style="{ width: `${((stepIndex + 1) / stepItems.length) * 100}%` }"></div>
        </div>
      </div>
      <div class="hidden sm:flex items-center justify-center overflow-x-auto no-scrollbar gap-6">
        <template v-for="(item, index) in stepItems" :key="item.id">
          <div
            class="flex shrink-0 items-center gap-2 transition-colors duration-200 sm:gap-2.5"
            :class="stepIndex >= index ? 'font-bold text-brand-600' : 'font-medium text-ink-400'"
          >
            <span
              class="flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold font-num shadow-[var(--shadow-e1)] transition-all duration-300 sm:h-8 sm:w-8 sm:text-sm"
              :class="stepIndex >= index ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-500'"
            >
              {{ index + 1 }}
            </span>
            <span class="whitespace-nowrap text-xs sm:text-sm">{{ item.label }}</span>
          </div>

          <div
            v-if="index < stepItems.length - 1"
            class="h-[2px] w-8 shrink-0 rounded-full transition-colors duration-300 sm:w-16"
            :class="stepIndex > index ? 'bg-brand-600' : 'bg-ink-200'"
          ></div>
        </template>
      </div>
    </div>

    <div
      v-if="!isAiFlow && !assisted && !isFailedRepairEntry && !isInterruptionRebookEntry && !(draftPromptVisible && currentBookingDraft && !restoredServerDraft)"
      class="animate-slide-up-delay-1"
    >
      <div
        v-if="currentBookingDraft"
        class="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-ink-200/85 bg-white px-3.5 py-2.5 shadow-2xs"
      >
        <p class="inline-flex items-center gap-2 text-xs text-ink-600" data-testid="booking-draft-expiry">
          <span class="h-2 w-2 rounded-full bg-brand-600 shrink-0" aria-hidden="true" />
          <span>
            <span class="font-medium text-ink-800">{{ describeBookingDraft(currentBookingDraft) }}</span>
            · Hết hạn <span class="font-num">{{ formatDraftExpiry(currentBookingDraft.expiresAt) }}</span>
          </span>
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <FhButton
            variant="secondary"
            size="sm"
            :loading="draftBusy"
            :disabled="draftBusy || loading || uploadingPhoto || !!pendingDraftSubmit"
            data-testid="booking-draft-save"
            @click="saveBookingDraft"
          >Lưu bản nháp</FhButton>
          <FhButton
            variant="ghost"
            size="sm"
            class="text-ink-600 hover:bg-danger-50/70 hover:text-danger-700"
            :disabled="draftBusy || loading || !!pendingDraftSubmit"
            data-testid="booking-draft-bar-discard"
            @click="requestDiscardBookingDraft"
          >Huỷ bản nháp</FhButton>
        </div>
      </div>
      <div v-else class="flex justify-end">
        <FhButton
          variant="ghost"
          size="sm"
          :loading="draftBusy"
          :disabled="draftBusy || loading || uploadingPhoto || !!pendingDraftSubmit"
          data-testid="booking-draft-save"
          @click="saveBookingDraft"
        >Lưu bản nháp</FhButton>
      </div>
    </div>

    <BookingDraftBanner
      v-if="draftPromptVisible && currentBookingDraft && !restoredServerDraft"
      class="animate-slide-up-delay-1"
      :draft="currentBookingDraft"
      :loading="draftBusy"
      resume-label="Tiếp tục đặt"
      test-id="booking-draft-prompt"
      resume-test-id="booking-draft-resume"
      discard-test-id="booking-draft-discard"
      @resume="resumeBookingDraft"
      @discard="discardBookingDraft"
    />
    <p v-if="draftWarning" role="status" class="rounded-lg border border-warning-200 bg-warning-50 p-3 text-sm text-warning-900" data-testid="booking-draft-warning">{{ draftWarning }}</p>
    <p v-if="restoredPhotoNotice" role="note" class="text-xs text-ink-600" data-testid="booking-draft-photo-note">Ảnh không được khôi phục từ bản nháp. Hãy tải lại ảnh cần thiết trước khi gửi yêu cầu.</p>
    <p v-if="draftNotice" role="status" class="text-sm text-ink-600" data-testid="booking-draft-notice">{{ draftNotice }}</p>
    <AssistedBookingIntro v-if="assisted" view="open" :draft="assistedDraft" :notice="assisted.notice.value" :price-changes="assisted.catalogChanges.value" />
    <PhoneVerifyNotice purpose="book" />

    <!-- Catalog failed: its own retry; addresses are loaded separately below. -->
    <div
      v-if="catalogLoadFailed"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-danger-200 bg-danger-50 p-3.5 text-sm text-danger-700"
      data-testid="booking-catalog-error"
    >
      <span>Chưa tải được dịch vụ, vui lòng thử lại.</span>
      <FhButton variant="secondary" size="sm" @click="loadCategories">Thử lại</FhButton>
    </div>

    <!-- A deep link that no longer points at a bookable service: guided, never a silent fallback. -->
    <div
      v-if="deepLinkError"
      role="alert"
      class="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-warning-200 bg-warning-50 p-3.5 text-sm text-warning-900"
      data-testid="booking-deeplink-error"
    >
      <AlertTriangle :size="17" class="mt-0.5 shrink-0 text-warning-600" />
      <span>{{ deepLinkError }}</span>
    </div>
    <p v-if="deepLinkLoading && !deepLinkError" class="text-xs text-ink-500">Đang tải dịch vụ từ liên kết…</p>

    <!-- Animated step containers -->
    <Transition name="wizard-step" mode="out-in">
      <!-- Step 1 of the assistant flow: describe the problem; the assistant picks the service. -->
      <div v-if="step === 1 && isAiFlow" key="step-1-ai" class="mx-auto w-full max-w-3xl space-y-5">
        <div>
          <h2 class="text-xl font-bold tracking-tight text-ink-900 sm:text-2xl">Mô tả sự cố để trợ lý AI phân tích</h2>
          <p class="mt-1 text-sm text-ink-500">
            Kể tình trạng thiết bị và gửi ảnh nếu có, trợ lý sẽ tự chọn dịch vụ phù hợp.
          </p>
        </div>

        <div class="space-y-5">
          <!-- Description, then one private, keyboard-operable dropzone. -->
          <section id="booking-requirements" class="scroll-mt-20 space-y-3 rounded-[var(--radius-lg)] border border-ink-200 bg-white p-5 shadow-[var(--shadow-e1)] sm:p-6">
            <label for="booking-description" class="flex items-center gap-1.5 text-sm font-semibold text-ink-900">
              <Sparkles :size="15" class="text-brand-600" />
              <span>Tình trạng thiết bị</span>
            </label>

            <p v-if="!description.trim()" class="sr-only" data-testid="ai-needs-description">
              {{ DESCRIBE_BEFORE_SEND }}
            </p>

            <textarea
              id="booking-description"
              v-model="description"
              maxlength="5000"
              rows="3"
              class="w-full rounded-[var(--radius-md)] border border-ink-200 bg-white p-3.5 text-xs leading-relaxed text-ink-900 placeholder:text-ink-400 transition-colors focus:border-brand-600 focus:outline-none sm:text-sm"
              placeholder="Ví dụ: máy lạnh chảy nước ở dàn lạnh, quạt kêu to và không mát…"
              data-testid="booking-description"
              @input="userModifiedDescription = true"
            ></textarea>
          </section>

          <section class="space-y-3" aria-label="Ảnh hiện trạng">
            <input
              ref="photoInput"
              type="file"
              accept="image/*,.heic,.heif"
              multiple
              class="hidden"
              @change="handlePhotoSelected"
            />

            <div
              role="button"
              tabindex="0"
              class="flex min-h-[100px] w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-md)] border-2 border-dashed px-3 py-3 text-center transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 motion-reduce:transition-none"
              :class="[
                isDraggingPhoto
                  ? 'border-brand-600 bg-brand-50 ring-4 ring-brand-500/20'
                  : 'border-brand-300 bg-brand-50/30 hover:bg-brand-50/70',
                uploadingPhoto ? 'pointer-events-none opacity-60' : '',
              ]"
              :aria-label="uploadingPhoto ? 'Đang tải ảnh hiện trạng' : `Tải ảnh hiện trạng, ${uploadedPhotos.length} trên 5 ảnh đã chọn`"
              :aria-disabled="uploadingPhoto"
              data-testid="booking-photo-picker"
              @click="openPhotoPicker"
              @keydown.enter.prevent="openPhotoPicker"
              @keydown.space.prevent="openPhotoPicker"
              @dragover.prevent="isDraggingPhoto = true"
              @dragleave.prevent="isDraggingPhoto = false"
              @drop.prevent="onPhotoDrop"
            >
              <LoaderCircle v-if="uploadingPhoto" :size="22" class="animate-spin text-brand-600" aria-hidden="true" />
              <Camera v-else :size="22" class="text-brand-600" aria-hidden="true" />
              <span class="text-xs font-medium text-ink-700">Thêm ảnh hoặc kéo thả vào đây</span>
            </div>
            <span v-if="uploadingPhoto" class="sr-only" role="status" aria-live="polite">Đang tải ảnh hiện trạng…</span>

            <div v-if="uploadedPhotos.length > 0" class="mt-3 flex flex-wrap gap-3">
              <div
                v-for="(photo, idx) in uploadedPhotos"
                :key="photo.localId"
                class="group relative h-20 w-20 overflow-hidden rounded-[var(--radius-md)] border border-ink-200 bg-ink-100 shadow-[var(--shadow-e1)]"
              >
                <img :src="photo.previewUrl" alt="Ảnh thiết bị đã chọn" class="h-full w-full object-cover" />

                <div v-if="!photo.uploadId" class="absolute inset-0 flex items-center justify-center bg-black/40 text-white">
                  <Sparkles class="animate-spin" :size="16" />
                </div>

                <button
                  type="button"
                  class="absolute right-1.5 top-1.5 rounded-full bg-black/60 p-1 text-white transition-colors hover:bg-danger-600"
                  aria-label="Xóa ảnh"
                  @click.stop="removePhoto(idx)"
                >
                  <Trash2 :size="12" />
                </button>
              </div>
            </div>
          </section>
        </div>

        <!-- Step 1 footer: the real action set. While the dock floats over the
             page this footer is inert, so only one set of actions is ever
             reachable by keyboard or screen reader. -->
        <div
          ref="stepFooterRef"
          :inert="showStepDock ? true : undefined"
          class="flex flex-col gap-3 border-t border-ink-100 pt-4 sm:flex-row sm:items-center sm:justify-end"
          data-testid="booking-step1-footer"
        >
          <FhButton
            variant="primary"
            size="lg"
            class="w-full px-7 shadow-[var(--shadow-e1)] sm:w-auto"
            :disabled="!description.trim()"
            :tabindex="showStepDock ? -1 : undefined"
            data-testid="step1-next"
            @click="startAiStep()"
          >
            Phân tích cùng AI <Sparkles :size="15" class="ml-1.5" />
          </FhButton>
        </div>

        <!-- The floating Previous/Next dock for the scrolled-away state. -->
        <BookingStepDock
          :show="showStepDock"
          next-label="Phân tích cùng AI"
          :next-disabled="!description.trim()"
          :hint="dockHint"
          @next="startAiStep()"
        />
      </div>

      <!-- Step 1, choosing yourself (PO 20/10/2026): one column of decisions, the summary beside it. -->
      <div v-else-if="step === 1" key="step-1" class="booking-layout">
        <div class="min-w-0 space-y-4">
          <section
            v-if="visitEnabled && !isAiFlow && !visitGrouping"
            class="relative overflow-hidden flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink-200 bg-gradient-to-r from-white via-white to-brand-50/85 px-4 py-3.5 sm:px-5 sm:py-4 text-sm"
            data-testid="visit-opt-in"
          >
            <div class="relative z-10 min-w-0 flex-1 pr-2">
              <p class="font-semibold text-ink-900">Có nhiều thiết bị cần sửa?</p>
              <p class="mt-0.5 text-xs text-ink-600">Gộp nhiều hạng mục sửa chữa trong cùng 1 lượt thợ ghé nhà.</p>
            </div>
            <div class="relative z-10 flex items-center gap-3 shrink-0">
              <FhButton variant="secondary" size="md" data-testid="visit-opt-in-action" @click="startVisitGrouping">Đặt nhiều thiết bị</FhButton>
              <img
                :src="'/images/ui/booking-multi-visit.png'"
                alt=""
                aria-hidden="true"
                data-testid="visit-opt-in-artwork"
                class="hidden sm:block h-16 w-20 object-contain select-none pointer-events-none"
                loading="lazy"
              />
            </div>
          </section>
          <section
            v-if="aiVisitDevices.length >= 2 && visitGrouping"
            class="space-y-1.5 rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-900 text-pretty"
            data-testid="ai-visit-note"
          >
            <p class="font-semibold">Trợ lý AI đã chọn sẵn dịch vụ cho {{ aiVisitDevices.length }} thiết bị</p>
            <ol class="space-y-0.5">
              <li v-for="(device, index) in aiVisitDevices" :key="`${device.deviceType}-${index}`" :data-testid="`ai-visit-device-${index}`">
                {{ index + 1 }}. {{ device.nameVi }}: {{ device.service?.nameVi }}
                <span v-if="aiVisitCurrent === device" class="font-semibold">(đang kiểm tra)</span>
              </li>
            </ol>
            <p v-if="aiVisitCurrent">Cho biết thêm về {{ aiVisitCurrent.nameVi.toLowerCase() }} ở bên dưới rồi bấm lưu, các thiết bị còn lại được chọn sẵn tiếp.</p>
            <p v-else>Kiểm tra lại trong danh sách bên dưới, bấm Sửa nếu cần đổi.</p>
            <button
              v-if="aiVisitQueue.length"
              type="button"
              class="min-h-11 font-semibold text-warning-900 underline underline-offset-2"
              data-testid="ai-visit-skip-rest"
              @click="skipRemainingAiDevices"
            >
              Không đặt các thiết bị còn lại
            </button>
          </section>
          <p
            v-else-if="aiVisitDevices.length === 1 && !visitGrouping"
            class="rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-900 text-pretty"
            data-testid="ai-visit-single-note"
          >
            Hiện chưa đặt được nhiều thiết bị trong một lượt, em điền sẵn thiết bị đầu tiên trợ lý gợi ý.
          </p>
          <section v-if="visitGrouping && !isAiFlow && !aiVisitSession" class="space-y-3 rounded-xl border border-brand-200 bg-brand-50/40 px-4 py-3 text-sm" aria-label="Đổi cách đặt lịch">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2">
                <span class="inline-flex items-center rounded-full bg-brand-600 px-2.5 py-0.5 text-xs font-semibold text-white">
                  Đang đặt nhiều thiết bị ({{ visitDeviceCount }}/{{ visitDeviceLimit }})
                </span>
                <span v-if="aiVisitDevices.length < 2" class="text-xs text-ink-600" data-testid="visit-grouping-note">
                  Chọn dịch vụ và bấm lưu từng máy vào lượt hẹn.
                </span>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <FhButton variant="ghost" size="sm" :disabled="loading || uploadingPhoto" :aria-expanded="singleSwitchOpen" aria-controls="visit-single-confirmation" data-testid="visit-switch-single" @click="openSingleDeviceSwitch"><ArrowLeft :size="15" class="mr-1" aria-hidden="true" /> Đặt 1 máy</FhButton>
              </div>
            </div>  
            <div v-if="singleSwitchOpen" id="visit-single-confirmation" class="space-y-3 border-t border-brand-200 pt-3" data-testid="visit-switch-confirmation" @keydown.esc.prevent="cancelSingleDeviceSwitch">
              <p class="text-warning-900">Chỉ giữ máy bạn chọn, các máy khác sẽ bị bỏ.</p>
              <fieldset class="space-y-2">
                <legend class="mb-2 font-semibold text-ink-900">Chọn máy muốn giữ</legend>
                <label v-for="(device, index) in extraDevices" :key="device.key" class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-ink-200 bg-white p-3">
                  <input v-model="singleDeviceKey" type="radio" name="visit-single-device" :value="device.key" class="mt-1 shrink-0 accent-brand-600 focus-visible:outline-2 focus-visible:outline-brand-600" :data-testid="`visit-single-choice-${index}`" />
                  <span class="min-w-0 break-words"><span class="font-semibold">Máy {{ index + 1 }} · {{ device.serviceName }}</span><span class="block text-ink-600">{{ device.key === editingSavedDeviceKey ? description : device.input.description || 'Chưa có mô tả' }}</span><span v-if="device.key === editingSavedDeviceKey" class="block text-ink-600">Giữ cả thay đổi đang nhập của máy này.</span></span>
                </label>
                <label v-if="!editingSavedDeviceKey" class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-ink-200 bg-white p-3">
                  <input v-model="singleDeviceKey" type="radio" name="visit-single-device" value="current" class="mt-1 shrink-0 accent-brand-600 focus-visible:outline-2 focus-visible:outline-brand-600" data-testid="visit-single-choice-current" />
                  <span class="min-w-0 break-words"><span class="font-semibold">{{ selectedService?.name || 'Chọn dịch vụ mới' }}</span><span class="block text-ink-600">{{ description || 'Thiết bị đang nhập' }}</span></span>
                </label>
              </fieldset>
              <div class="flex flex-col gap-2 sm:flex-row">
                <FhButton variant="secondary" size="md" data-testid="visit-switch-cancel" @click="cancelSingleDeviceSwitch">Giữ đặt nhiều máy</FhButton>
                <FhButton variant="primary" size="md" :disabled="loading || uploadingPhoto" data-testid="visit-switch-confirm" @click="confirmSingleDeviceSwitch">Xác nhận đặt 1 máy</FhButton>
              </div>
            </div>
          </section>
          <section
            v-if="extraDevices.length || recentlyRemovedDevice"
            class="space-y-3 rounded-2xl border border-ink-200 bg-white p-4 text-sm sm:p-5 shadow-xs transition-all"
            data-testid="visit-devices-banner"
          >
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-2.5">
                <span class="flex h-7 w-7 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-700 border border-brand-200">
                  {{ extraDevices.length }}
                </span>
                <h2 v-if="extraDevices.length" class="font-semibold text-ink-900">
                  Thiết bị đã lưu ({{ extraDevices.length }}/{{ visitDeviceLimit }})
                </h2>
              </div>
              <button
                v-if="extraDevices.length"
                type="button"
                class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-ink-600 hover:bg-ink-50 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 transition-colors"
                :aria-expanded="savedDevicesExpanded"
                @click="savedDevicesExpanded = !savedDevicesExpanded"
              >
                <span>{{ savedDevicesExpanded ? 'Thu gọn' : 'Xem chi tiết' }}</span>
                <ChevronDown :size="15" class="transition-transform duration-300" :class="savedDevicesExpanded ? 'rotate-180' : 'rotate-0'" aria-hidden="true" />
              </button>
            </div>

            <!-- Collapsed summary preview -->
            <transition
              enter-active-class="transition-all duration-200 ease-out"
              enter-from-class="opacity-0 -translate-y-1"
              enter-to-class="opacity-100 translate-y-0"
              leave-active-class="transition-all duration-150 ease-in"
              leave-from-class="opacity-100 translate-y-0"
              leave-to-class="opacity-0 -translate-y-1"
            >
              <div
                v-if="!savedDevicesExpanded && extraDevices.length"
                class="flex flex-wrap items-center gap-2 rounded-xl border border-ink-200 bg-ink-50/60 px-3.5 py-2.5 text-xs text-ink-700"
              >
                <span
                  v-for="(device, index) in extraDevices"
                  :key="device.key"
                  class="inline-flex items-center gap-1.5 rounded-md bg-white px-2.5 py-1 font-medium border border-ink-200 shadow-2xs"
                >
                  <img
                    :src="serviceArtworkUrlById(device.input.serviceId, device.serviceName)"
                    alt=""
                    loading="lazy"
                    aria-hidden="true"
                    class="h-4 w-4 shrink-0 object-contain"
                  />
                  <span class="font-bold text-brand-700">Máy {{ index + 1 }}:</span>
                  <span class="truncate max-w-[140px] sm:max-w-[200px] text-ink-800">{{ device.serviceName }}</span>
                </span>
              </div>
            </transition>

            <!-- Expanded list -->
            <transition
              enter-active-class="transition-[opacity,transform] duration-300 ease-out motion-reduce:transition-none"
              enter-from-class="opacity-0 -translate-y-2"
              enter-to-class="opacity-100 translate-y-0"
              leave-active-class="transition-[opacity,transform] duration-200 ease-in motion-reduce:transition-none"
              leave-from-class="opacity-100 translate-y-0"
              leave-to-class="opacity-0 -translate-y-2"
            >
              <ol v-show="savedDevicesExpanded && extraDevices.length" class="divide-y divide-ink-100">
                <li v-for="(device, index) in extraDevices" :key="device.key" class="space-y-2.5 py-3.5 first:pt-0 last:pb-0" :data-testid="`visit-device-${index}`">
                  <div class="flex items-start gap-3.5">
                    <span class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-ink-100 bg-ink-50 p-1.5">
                      <img
                        :src="serviceArtworkUrlById(device.input.serviceId, device.serviceName)"
                        alt=""
                        loading="lazy"
                        aria-hidden="true"
                        :data-testid="`visit-saved-artwork-${index}`"
                        class="h-full w-full object-contain"
                      />
                    </span>
                    <div class="min-w-0 flex-1">
                      <p class="break-words text-sm sm:text-base font-semibold leading-snug text-ink-900 text-pretty">Máy {{ index + 1 }} · {{ device.serviceName }}</p>
                      <p v-if="device.deviceText" class="mt-0.5 text-xs sm:text-sm text-ink-600 text-pretty">{{ device.deviceText }}</p>
                      <p class="mt-1 text-sm text-ink-600 font-num">Tiền công<template v-if="device.price.kind === 'range'"> tham khảo</template>: <span class="font-medium text-ink-800">{{ priceTextOf(device.price) }}</span></p>
                    </div>
                    <div class="flex shrink-0 justify-end gap-1">
                      <button type="button" class="min-h-11 min-w-11 rounded-lg px-2 text-sm font-semibold text-brand-700 hover:bg-brand-50 enabled:active:scale-[0.96] motion-reduce:enabled:active:scale-100 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 transition-[background-color,transform] duration-150 ease-out" :aria-label="`Sửa máy ${index + 1}: ${device.serviceName}`" :disabled="!!editingSavedDeviceKey" :data-testid="`visit-device-edit-${index}`" @click="editSavedDevice(device.key)">Sửa</button>
                      <button type="button" class="min-h-11 min-w-11 rounded-lg px-2 text-sm font-semibold text-danger-700 hover:bg-danger-50 enabled:active:scale-[0.96] motion-reduce:enabled:active:scale-100 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger-600 transition-[background-color,transform] duration-150 ease-out" :aria-label="`Bỏ máy ${index + 1}: ${device.serviceName}`" :disabled="!!editingSavedDeviceKey" :data-testid="`visit-device-remove-${index}`" @click="removeExtraDevice(device.key)">Bỏ</button>
                    </div>
                  </div>
                  <p class="line-clamp-2 break-words text-sm text-ink-700 text-pretty sm:pl-[3.875rem]" :data-testid="`visit-device-description-${index}`">{{ device.input.description || 'Chưa có mô tả' }}</p>
                  <div v-if="device.photos.length" class="flex flex-wrap items-center gap-2 sm:pl-[3.875rem]" :aria-label="`Ảnh máy ${index + 1}`">
                    <img v-for="(photo, photoIndex) in device.photos" :key="photo.localId" :src="photo.previewUrl" :alt="`Ảnh ${photoIndex + 1} của máy ${index + 1}`" class="h-12 w-12 rounded-lg border border-ink-200 object-cover" />
                    <span class="text-xs text-ink-600">{{ device.photos.length }} ảnh</span>
                  </div>
                </li>
              </ol>
            </transition>

            <Transition name="fh-fade-slide">
              <div v-if="recentlyRemovedDevice" class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-200 bg-ink-50 px-3.5 py-2.5" role="status">
                <span class="text-xs text-ink-700">Đã bỏ một thiết bị.</span>
                <button type="button" class="min-h-9 text-xs font-semibold text-brand-700 hover:underline" data-testid="visit-device-undo" @click="undoRemoveExtraDevice">Hoàn tác</button>
              </div>
            </Transition>
          </section>

          <section
            v-if="!assisted && (!selectedService || pickerOpen) && (!visitGrouping || extraDevices.length < visitDeviceLimit || editingSavedDeviceKey)"
            ref="finderRef"
            class="space-y-4 rounded-2xl border border-ink-200 bg-white p-5 sm:p-6"
            aria-labelledby="booking-finder-title"
          >
            <h2 id="booking-finder-title" class="text-lg font-semibold text-ink-900">Bạn cần sửa gì?</h2>
            <label class="flex h-12 items-center gap-2.5 rounded-xl border border-ink-300 px-3.5 focus-within:border-brand-600 focus-within:ring-2 focus-within:ring-brand-500/20">
              <Search :size="18" class="shrink-0 text-ink-400" aria-hidden="true" />
              <span class="sr-only">Tìm dịch vụ</span>
              <input
                v-model="searchQuery"
                type="text"
                inputmode="search"
                enterkeyhint="search"
                autocomplete="off"
                class="h-full min-w-0 flex-1 bg-transparent text-base text-ink-900 placeholder:text-ink-400 focus:outline-none sm:text-sm"
                placeholder="Tên dịch vụ hoặc thiết bị, ví dụ: máy lạnh chảy nước"
                data-testid="booking-service-search"
              />
              <button v-if="searchQuery" type="button" class="flex h-11 w-11 items-center justify-center rounded-lg text-ink-500 hover:bg-ink-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600" aria-label="Xóa tìm kiếm" data-testid="booking-service-search-clear" @click="searchQuery = ''">
                <X :size="16" aria-hidden="true" />
              </button>
            </label>

            <div v-if="catalogLoading" class="flex gap-2" aria-busy="true" aria-label="Đang tải nhóm dịch vụ" data-testid="booking-categories-skeleton">
              <FhSkeleton v-for="i in 5" :key="i" width="88px" height="36px" rounded="full" />
            </div>
            <div v-else-if="categories.length > 0" class="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 no-scrollbar lg:flex-wrap lg:overflow-visible" role="group" aria-label="Nhóm dịch vụ">
              <button
                v-for="cat in [{ id: '', name: 'Tất cả' }, ...categoryFilters]"
                :key="cat.id || 'all'"
                type="button"
                class="h-11 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-sm transition-colors"
                :class="selectedCategoryId === cat.id ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700' : 'border-ink-200 bg-white font-medium text-ink-600 hover:border-brand-300'"
                :aria-pressed="selectedCategoryId === cat.id"
                data-testid="booking-category-filter"
                @click="onCategoryFilterChange(cat.id)"
              >{{ cat.name }}</button>
            </div>

            <div v-if="selectedOutsideFilter" class="flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-ink-200 bg-ink-50 px-3 text-sm text-ink-700" data-testid="selected-outside-filter" role="status">
              <span class="py-2">Dịch vụ đã chọn vẫn được giữ.</span>
              <button type="button" class="min-h-11 font-semibold text-brand-700 hover:underline" data-testid="selected-outside-filter-show" @click="revealSelectedService">Xem dịch vụ đã chọn</button>
            </div>

            <div v-if="catalogLoading" class="grid gap-2 sm:grid-cols-2" aria-busy="true" aria-label="Đang tải dịch vụ">
              <FhSkeleton v-for="i in 6" :key="i" height="56px" rounded="lg" />
            </div>
            <div v-else-if="visibleServices.length > 0" id="booking-service-list" class="space-y-5" role="group" aria-label="Danh sách dịch vụ" data-testid="booking-service-list">
              <div v-for="group in serviceGroups" :key="group.name || 'all'" class="space-y-2">
                <h3 v-if="group.name" class="text-xs font-semibold text-ink-500">{{ group.name }}</h3>
                <div class="grid gap-2 sm:grid-cols-2">
                  <CompactServiceCard
                    v-for="svc in group.items"
                    :key="svc.id"
                    :service="svc"
                    :selected="svc.id === selectedServiceId"
                    @select="onServiceSelected"
                    @details="openServiceDetails"
                  />
                </div>
              </div>
            </div>
            <div v-else-if="categories.length > 0" class="space-y-3 rounded-2xl border border-dashed border-ink-300 bg-ink-50/70 p-6 text-center" data-testid="booking-services-empty">
              <div class="mx-auto max-w-[120px] flex items-center justify-center">
                <img
                  :src="'/images/ui/empty-state-search-service.png'"
                  alt=""
                  class="w-full h-auto max-h-24 object-contain drop-shadow-sm select-none pointer-events-none"
                  loading="lazy"
                />
              </div>
              <div class="space-y-1">
                <p class="text-sm font-semibold text-ink-900">Không tìm thấy dịch vụ phù hợp</p>
                <p class="text-xs sm:text-sm text-ink-500">Thử từ khóa khác hoặc xóa bộ lọc để xem toàn bộ danh mục dịch vụ.</p>
              </div>
              <button type="button" class="inline-flex min-h-10 items-center rounded-xl border border-ink-200 bg-white px-4 text-xs sm:text-sm font-semibold text-brand-700 hover:bg-brand-50 shadow-2xs transition-colors" @click="resetServiceFilters">Xóa bộ lọc</button>
            </div>
            <div v-else-if="!catalogLoadFailed" class="space-y-2 rounded-2xl border border-dashed border-ink-300 bg-ink-50/70 p-6 text-center" data-testid="booking-catalog-empty">
              <div class="mx-auto max-w-[120px] flex items-center justify-center">
                <img
                  :src="'/images/ui/empty-state-search-service.png'"
                  alt=""
                  class="w-full h-auto max-h-24 object-contain drop-shadow-sm select-none pointer-events-none"
                  loading="lazy"
                />
              </div>
              <p class="text-sm text-ink-600">Hiện chưa có dịch vụ nào khả dụng. Vui lòng thử lại sau.</p>
            </div>
            <button
              v-if="!catalogLoading && isDefaultCatalog && matchingServices.length > 8"
              type="button"
              class="min-h-11 text-sm font-semibold text-brand-700 hover:underline"
              :aria-expanded="servicesExpanded"
              aria-controls="booking-service-list"
              data-testid="booking-services-expand"
              @click="servicesExpanded = !servicesExpanded"
            >{{ servicesExpanded ? 'Thu gọn' : `Xem tất cả ${matchingServices.length} dịch vụ` }}</button>
            <p v-if="!catalogLoading && !catalogLoadFailed && categories.length > 0" class="sr-only" role="status" data-testid="booking-service-result-count">
              Đã hiển thị {{ visibleServices.length }} dịch vụ
            </p>
          </section>

          <!-- Chosen: one line, the list folds away. -->
          <section v-else-if="selectedService" class="rounded-2xl border border-ink-200 bg-white px-5 py-4 sm:px-6" data-testid="selected-service-recap" tabindex="-1" aria-live="polite">
            <div class="flex flex-wrap items-center gap-x-3.5 gap-y-2">
              <span class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-ink-100 bg-ink-50 p-1.5">
                <img
                  :src="getServiceArtworkUrl(selectedService)"
                  alt=""
                  loading="lazy"
                  class="h-full w-full object-contain"
                  aria-hidden="true"
                />
              </span>
              <div class="min-w-0 flex-1">
                <p class="text-xs text-ink-500">{{ selectedCategoryName || 'Dịch vụ' }}</p>
                <p class="text-base font-semibold text-ink-900 text-pretty" data-testid="recap-service-name">{{ selectedService.name }}</p>
                <p class="text-sm text-ink-500" data-testid="recap-price">
                  <template v-if="isFixedPrice && selectedFixedPrice !== null"><FhMoney :amount="selectedFixedPrice" /> / {{ selectedService.unit?.trim() || 'thiết bị' }}</template>
                  <template v-else-if="isServiceBookable(selectedService)">{{ catalogPriceLabel(selectedService).text }}</template>
                </p>
              </div>
              <div v-if="isFixedPrice && selectedFixedPrice !== null && !visitGrouping" class="flex items-center gap-1" role="group" aria-label="Số lượng thiết bị">
                <button type="button" class="flex h-11 w-11 items-center justify-center rounded-xl border border-ink-200 text-ink-700 disabled:opacity-40" :disabled="quantity <= 1" aria-label="Giảm số lượng" data-testid="booking-quantity-decrease" @click="setQuantity(quantity - 1)"><Minus :size="15" aria-hidden="true" /></button>
                <span class="w-8 text-center font-semibold font-num" data-testid="booking-quantity">{{ quantity }}</span>
                <button type="button" class="flex h-11 w-11 items-center justify-center rounded-xl border border-ink-200 text-ink-700 disabled:opacity-40" :disabled="quantity >= 1000" aria-label="Tăng số lượng" data-testid="booking-quantity-increase" @click="setQuantity(quantity + 1)"><Plus :size="15" aria-hidden="true" /></button>
              </div>
              <p v-if="assisted && !(isFixedPrice && selectedFixedPrice !== null) && quantity > 1" class="text-sm text-ink-700" data-testid="assisted-quantity">Số lượng: <span class="font-num">{{ quantity }}</span></p>
              <div v-if="!assisted" class="flex items-center gap-1">
                <button type="button" class="min-h-11 px-2 text-sm font-semibold text-brand-700 hover:underline" data-testid="recap-change" @click="changeService">Đổi</button>
                <button type="button" class="flex h-11 w-11 items-center justify-center rounded-xl text-ink-500 hover:bg-ink-50 hover:text-ink-800" aria-label="Bỏ chọn dịch vụ" data-testid="recap-clear" @click="clearAndOpenPicker"><X :size="16" aria-hidden="true" /></button>
              </div>
            </div>
            <p v-if="!isServiceBookable(selectedService)" class="mt-3 text-sm text-danger-700" data-testid="recap-unavailable">Dịch vụ này tạm chưa đặt được, bạn chọn dịch vụ khác nhé.</p>
          </section>

          <div ref="requirementsRef" class="booking-request-configuration space-y-4" tabindex="-1" aria-label="Thông tin yêu cầu" data-testid="booking-request-configuration">
            <section
              v-if="visitEnabled && !isAiFlow && visitGrouping && selectedServiceId"
              class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-brand-200 bg-brand-50/70 p-4 text-sm shadow-sm"
              data-testid="visit-current-device"
            >
              <div class="flex items-center gap-3">
                <span class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white shadow-xs">
                  {{ editingSavedDeviceKey ? '✎' : extraDevices.length + 1 }}
                </span>
                <div>
                  <p class="font-semibold text-ink-900">
                    {{ editingSavedDeviceKey ? 'Đang sửa thiết bị đã lưu' : `Máy ${extraDevices.length + 1}: ${selectedService?.name || 'Thiết bị đang chọn'}` }}
                  </p>
                  <p class="text-xs text-ink-600">
                    {{ editingSavedDeviceKey ? 'Cập nhật thông tin bên dưới rồi bấm lưu thay đổi.' : canSaveAndNextAi ? `Lưu máy này để mô tả tiếp ${aiNextDeviceName}.` : canSaveLastAndContinue ? `Đã đủ ${visitDeviceLimit} máy, lưu để tiếp tục sang bước 2.` : 'Bấm thêm vào lượt để lưu máy này và tiếp tục chọn máy khác.' }}
                  </p>
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                <FhButton
                  v-if="editingSavedDeviceKey || canAddDevice || canSaveLastAndContinue"
                  variant="primary"
                  size="md"
                  :disabled="loading || uploadingPhoto"
                  :data-testid="editingSavedDeviceKey ? 'visit-device-edit-save' : 'visit-add-device-step1'"
                  @click="canSaveLastAndContinue ? goToStep2() : addAnotherDevice()"
                >
                  <Plus :size="16" class="mr-1.5" /> {{ editingSavedDeviceKey ? 'Lưu thay đổi' : canSaveAndNextAi ? `Lưu và mô tả ${aiNextDeviceName}` : canSaveLastAndContinue ? `Lưu máy ${visitDeviceLimit} và tiếp tục` : 'Thêm thiết bị này vào lượt' }}
                </FhButton>
                <FhButton
                  v-if="editingSavedDeviceKey"
                  variant="ghost"
                  size="md"
                  :disabled="loading || uploadingPhoto"
                  data-testid="visit-device-edit-cancel"
                  @click="cancelSavedDeviceEdit"
                >
                  Hủy sửa
                </FhButton>
                <FhButton
                  v-if="showVisitSupport && !aiVisitSession && !consultationSent"
                  variant="ghost"
                  size="md"
                  class="text-brand-700"
                  data-testid="visit-consultation-open"
                  :aria-expanded="consultationOpen"
                  aria-controls="visit-consultation-form"
                  @click="openVisitConsultation"
                >
                  Muốn sửa nhiều hơn {{ visitDeviceLimit }} máy?
                </FhButton>
                <span
                  v-else-if="visitDeviceCount > visitDeviceLimit"
                  class="rounded-lg bg-warning-50 px-3 py-2 text-warning-800"
                  data-testid="visit-device-limit"
                >
                  Tối đa {{ visitDeviceLimit }} thiết bị mỗi lần đặt.
                </span>
              </div>
            </section>

            <section
              v-if="showVisitSupport && (consultationOpen || consultationSent || !selectedServiceId)"
              class="space-y-3 rounded-2xl border border-ink-200 bg-white p-4 text-sm sm:p-6"
              data-testid="visit-limit-support"
            >
              <div>
                <h2 class="font-semibold text-ink-900">Muốn sửa nhiều hơn {{ visitDeviceLimit }} máy?</h2>
                <p class="mt-1 text-ink-600">Mỗi lượt tối đa {{ visitDeviceLimit }} máy. Quản lý dịch vụ sẽ tư vấn sắp xếp thêm thiết bị.</p>
                <p v-if="visitHotline" class="mt-1 text-ink-600">Hotline hỗ trợ: <a class="font-semibold text-brand-700 underline" :href="`tel:${visitHotline}`">{{ visitHotline }}</a></p>
              </div>
              <div v-if="!consultationOpen && !consultationSent" class="flex flex-wrap items-center gap-x-2 text-ink-600">
                <span>Đã lưu {{ extraDevices.length }}/{{ visitDeviceLimit }} thiết bị.</span>
                <FhButton variant="ghost" size="md" data-testid="visit-consultation-open" @click="openVisitConsultation">Liên hệ FixHome hỗ trợ</FhButton>
              </div>
              <div v-if="consultationSent" class="space-y-3" data-testid="visit-consultation">
                <p class="rounded-lg bg-success-50 px-3 py-2 text-success-800" role="status">Đã gửi yêu cầu hỗ trợ.</p>
              </div>
              <div v-else-if="consultationOpen" id="visit-consultation-form" class="space-y-3" data-testid="visit-consultation">
                <h3 class="font-semibold text-ink-900">Cần sửa thêm thiết bị?</h3>
                <p class="text-ink-600">Gửi yêu cầu tới Quản lý dịch vụ. Thao tác này không đặt lịch hoặc thêm máy thứ tư vào lượt.</p>
                <ul class="space-y-1 break-words text-ink-700" aria-label="Thiết bị gửi kèm yêu cầu hỗ trợ" data-testid="visit-consultation-devices">
                  <li v-for="name in consultationDevices" :key="name">{{ name }}</li>
                </ul>
                <p v-if="consultationError" role="alert" class="rounded-lg border border-danger-200 bg-danger-50 p-3 text-danger-800" data-testid="visit-consultation-error">{{ consultationError }}</p>
                <label for="visit-consultation-message" class="block font-medium text-ink-800">Ghi chú thêm (không bắt buộc)</label>
                <textarea id="visit-consultation-message" v-model="consultationMessage" rows="3" maxlength="1000" class="w-full rounded-xl border border-ink-300 bg-white p-3 text-base focus:border-brand-600 focus:outline-none sm:text-sm" data-testid="visit-consultation-message" />
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <span class="text-xs text-ink-500">{{ consultationMessage.trim().length }}/1000 ký tự</span>
                  <div class="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                    <FhButton variant="ghost" size="md" :disabled="consultationSubmitting" data-testid="visit-consultation-close" @click="closeVisitConsultation">Đóng</FhButton>
                    <FhButton variant="secondary" size="md" :loading="consultationSubmitting" :disabled="consultationSubmitting || consultationOutcomeUnknown || consultationMessage.trim().length > 1000" data-testid="visit-consultation-submit" @click="sendVisitConsultation">Gửi yêu cầu hỗ trợ</FhButton>
                  </div>
                </div>
              </div>
            </section>
            <BookingDeviceDetails
              v-if="selectedServiceId"
              :key="`${selectedServiceId}:${devicePricingRevision}`"
              :service-id="selectedServiceId"
              :device-attributes="deviceAttributes"
              :selected-variant-code="selectedVariantCode"
              @update:device-attributes="deviceAttributes = $event"
              @update:selected-variant-code="selectedVariantCode = $event"
              @update:preview="catalogPricingPreview = $event"
            />

            <section v-if="assisted && selectedServiceId" class="space-y-1.5 rounded-2xl border border-ink-200 bg-white p-5 sm:p-6">
              <label for="assisted-brand" class="block text-base font-semibold text-ink-900">Hãng máy <span class="text-xs font-normal text-ink-500">Không bắt buộc</span></label>
              <input id="assisted-brand" v-model="assistedBrand" type="text" :maxlength="ASSISTED_BRAND_MAX" placeholder="Ví dụ: Daikin, LG"
                class="h-12 w-full rounded-xl border border-ink-300 bg-white px-3.5 text-base text-ink-900 placeholder:text-ink-400 focus:border-brand-600 focus:outline-none sm:text-sm" data-testid="assisted-brand" />
            </section>

            <section v-if="selectedServiceId" id="booking-requirements" class="scroll-mt-24 space-y-3 rounded-2xl border border-ink-200 bg-white p-5 sm:p-6" aria-label="Tình trạng máy">
              <label for="booking-description" class="flex items-baseline justify-between gap-3">
                <span class="text-base font-semibold text-ink-900">Tình trạng máy <span v-if="descriptionRequired" class="text-danger-600">*</span></span>
                <span v-if="!descriptionRequired" class="text-xs text-ink-500">Không bắt buộc</span>
              </label>
              <textarea
                id="booking-description"
                v-model="description"
                maxlength="5000"
                rows="3"
                class="w-full rounded-xl border border-ink-300 bg-white p-3.5 text-base leading-relaxed text-ink-900 placeholder:text-ink-400 focus:border-brand-600 focus:outline-none sm:text-sm"
                placeholder="Ví dụ: máy chảy nước ở dàn lạnh, lâu chưa vệ sinh"
                data-testid="booking-description"
                @input="userModifiedDescription = true"
              ></textarea>
              <div v-if="categorySymptoms.length" class="flex flex-wrap gap-2">
                <button
                  v-for="sym in categorySymptoms"
                  :key="sym"
                  type="button"
                  class="h-11 rounded-full border px-3.5 text-sm transition-all duration-150 active:scale-95 cursor-pointer select-none"
                  :class="hasSymptom(sym) ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700 shadow-xs ring-1 ring-brand-500/20' : 'border-ink-200 bg-ink-50 text-ink-600 hover:border-brand-300 hover:bg-white'"
                  :aria-pressed="hasSymptom(sym)"
                  @click="toggleSymptom(sym)"
                >{{ sym }}</button>
              </div>

              <div class="flex flex-wrap items-center gap-3 pt-2" aria-label="Ảnh hiện trạng">
                <input ref="photoInput" type="file" accept="image/*,.heic,.heif" multiple class="hidden" @change="handlePhotoSelected" />
                <div v-for="(photo, idx) in uploadedPhotos" :key="photo.localId" class="relative h-[72px] w-[72px] overflow-hidden rounded-xl border border-ink-200 bg-ink-100">
                  <img :src="photo.previewUrl" alt="Ảnh thiết bị đã chọn" class="h-full w-full object-cover" />
                  <div v-if="!photo.uploadId" class="absolute inset-0 flex items-center justify-center bg-black/40 text-white"><LoaderCircle class="animate-spin" :size="16" /></div>
                  <button type="button" class="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-xl bg-black/60 text-white hover:bg-danger-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600" aria-label="Xóa ảnh" @click.stop="removePhoto(idx)"><Trash2 :size="12" /></button>
                </div>
                <div
                  v-if="uploadedPhotos.length < 5"
                  role="button"
                  tabindex="0"
                  class="flex h-[72px] w-[72px] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed text-xs text-ink-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  :class="[isDraggingPhoto ? 'border-brand-600 bg-brand-50' : 'border-ink-400 bg-white hover:bg-ink-50', uploadingPhoto ? 'pointer-events-none opacity-60' : '']"
                  :aria-label="uploadingPhoto ? 'Đang tải ảnh hiện trạng' : `Tải ảnh hiện trạng, ${uploadedPhotos.length} trên 5 ảnh đã chọn`"
                  :aria-disabled="uploadingPhoto"
                  data-testid="booking-photo-picker"
                  @click="openPhotoPicker"
                  @keydown.enter.prevent="openPhotoPicker"
                  @keydown.space.prevent="openPhotoPicker"
                  @dragover.prevent="isDraggingPhoto = true"
                  @dragleave.prevent="isDraggingPhoto = false"
                  @drop.prevent="onPhotoDrop"
                >
                  <LoaderCircle v-if="uploadingPhoto" :size="18" class="animate-spin text-brand-600" aria-hidden="true" />
                  <Camera v-else :size="18" aria-hidden="true" />
                  <span>Thêm ảnh</span>
                </div>
                <span v-if="uploadedPhotos.length === 0" class="text-sm text-ink-500">Ảnh giúp thợ chuẩn bị đúng đồ nghề.</span>
                <span v-if="uploadingPhoto" class="sr-only" role="status" aria-live="polite">Đang tải ảnh hiện trạng…</span>
              </div>
            </section>
          </div>
        </div>

        <BookingSummary
          :service-name="visitSummaryDevices?.length ? `${visitSummaryDevices.length} thiết bị` : selectedService?.name ?? (extraDevices.length ? `${extraDevices.length} thiết bị đã lưu` : null)"
          :device-text="deviceSummaryText"
          :price="visitSummaryPrice"
          :devices="visitSummaryDevices"
          :cta-label="visitGrouping && editingSavedDeviceKey ? 'Lưu thay đổi' : canSaveAndContinue ? `Lưu máy ${extraDevices.length + 1} và tiếp tục` : canSaveAndNextAi ? `Lưu máy ${extraDevices.length + 1}, sang ${aiNextDeviceName}` : visitGrouping && extraDevices.length && selectedServiceId ? `Lưu máy ${extraDevices.length + 1} trước khi tiếp tục` : visitGrouping && extraDevices.length && !selectedServiceId ? (extraDevices.length === visitDeviceLimit ? `Tiếp tục với ${visitDeviceLimit} thiết bị` : `Tiếp tục với ${extraDevices.length} thiết bị đã lưu`) : visitGrouping && selectedServiceId ? `Tiếp tục với ${visitDeviceCount} thiết bị` : 'Tiếp tục'"
          cta-testid="step1-next"
          :cta-disabled="!canContinueFromStep1"
          @next="goToStep2"
        />
      </div>
      <!-- Step 2: address and time, the summary beside it. -->
      <div v-else-if="step === 2" key="step-2" class="booking-layout">
        <div class="min-w-0 space-y-4">
          <BookingNoticeBanner
            v-if="areaPausedMessage"
            variant="warning"
            title="Khu vực đang tạm dừng nhận đơn"
            :description="areaPausedMessage"
            :primary-cta="{ label: 'Chọn địa chỉ khác', onClick: chooseAnotherAddress }"
            data-testid="booking-area-paused"
          />
          <section class="space-y-3 rounded-2xl border border-ink-200 bg-white p-5 sm:p-6" aria-labelledby="booking-address-title">
            <div class="flex items-baseline justify-between gap-3">
              <h2 id="booking-address-title" class="text-lg font-semibold text-ink-900">Địa chỉ sửa chữa</h2>
              <span v-if="!addressesLoading && addresses.length > 1" class="text-xs text-ink-500">{{ addresses.length }} địa chỉ đã lưu</span>
            </div>
            <p v-if="visitGrouping && extraDevices.length > 0" class="text-xs text-ink-500" data-testid="visit-shared-address-note">
              Các thiết bị trong lượt sửa dùng cùng một địa chỉ (nếu khác địa chỉ, vui lòng tạo đơn mới).
            </p>

            <div v-if="addressesLoading" class="space-y-2" aria-busy="true" aria-label="Đang tải địa chỉ">
              <FhSkeleton height="64px" rounded="lg" />
            </div>
            <div v-else-if="addressesLoadFailed" role="alert" class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger-200 bg-danger-50 p-3.5 text-sm text-danger-700" data-testid="booking-addresses-error">
              <span>Chưa tải được địa chỉ, vui lòng thử lại.</span>
              <FhButton variant="secondary" size="sm" @click="loadAddresses">Thử lại</FhButton>
            </div>
            <div v-else-if="addresses.length > 0" class="space-y-2">
              <div class="flex items-center gap-3 rounded-xl border border-ink-200 px-4 py-3">
                <MapPin :size="18" class="shrink-0 text-ink-400" aria-hidden="true" />
                <div class="min-w-0 flex-1">
                  <p class="flex items-center gap-2 text-sm font-semibold text-ink-900">
                    {{ selectedAddress?.label || 'Địa chỉ' }}
                    <span v-if="selectedAddress?.isDefault" class="text-xs font-normal text-ink-500">· Mặc định</span>
                  </p>
                  <p class="line-clamp-2 text-sm text-ink-600">{{ selectedAddress ? addressLine(selectedAddress) : 'Vui lòng chọn địa chỉ' }}</p>
                </div>
                <button type="button" class="min-h-11 px-1 text-sm font-semibold text-brand-700 hover:underline" data-testid="booking-address-toggle" :aria-expanded="isAddressDropdownOpen" @click="toggleAddressDropdown">
                  {{ isAddressDropdownOpen ? 'Đóng' : addresses.length > 1 ? 'Đổi' : 'Đổi hoặc thêm' }}
                </button>
              </div>
              <div v-if="isAddressDropdownOpen" class="space-y-1.5 rounded-xl border border-ink-200 p-2" role="listbox" aria-label="Sổ địa chỉ">
                <button
                  v-for="addr in addresses"
                  :key="addr.id"
                  type="button"
                  role="option"
                  :aria-selected="selectedAddressId === addr.id"
                  class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left"
                  :class="selectedAddressId === addr.id ? 'bg-brand-50' : 'hover:bg-ink-50'"
                  @click="selectAddress(addr.id)"
                >
                  <div class="min-w-0 flex-1">
                    <p class="text-sm font-semibold text-ink-900">{{ addr.label || 'Địa chỉ' }}<span v-if="addr.isDefault" class="font-normal text-ink-500"> · Mặc định</span></p>
                    <p class="truncate text-sm text-ink-600">{{ addressLine(addr) }}</p>
                  </div>
                  <CheckCircle2 v-if="selectedAddressId === addr.id" :size="16" class="shrink-0 text-brand-600" />
                </button>
                <button v-if="assisted" type="button" class="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg text-sm font-semibold text-brand-700 hover:bg-brand-50" data-testid="assisted-address-reload" @click="loadAddresses"><RotateCcw :size="14" /> Tải lại địa chỉ</button>
                <router-link to="/app/profile" :target="newTab" class="flex min-h-11 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold text-brand-700 hover:bg-brand-50">
                  <Plus :size="14" /> Thêm địa chỉ mới
                </router-link>
              </div>
            </div>
            <div v-else class="space-y-3 rounded-xl border border-dashed border-ink-300 bg-ink-50 p-6 text-center">
              <p class="text-sm font-semibold text-ink-800">Bạn chưa có địa chỉ nào</p>
              <p class="text-sm text-ink-500">Thêm địa chỉ nhà để thợ tới sửa.</p>
              <button v-if="assisted" type="button" class="mr-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-ink-300 bg-white px-4 text-sm font-semibold text-ink-800 hover:bg-ink-50" @click="loadAddresses"><RotateCcw :size="14" /> Tải lại địa chỉ</button>
              <router-link to="/app/profile" :target="newTab" class="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">
                <Plus :size="14" /> Thêm địa chỉ mới
              </router-link>
            </div>
          </section>

          <section class="space-y-4 rounded-2xl border border-ink-200 bg-white p-5 sm:p-6" aria-labelledby="booking-time-title">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <h2 id="booking-time-title" class="text-lg font-semibold text-ink-900">Thời gian</h2>
              <BookingModeSwitch v-model="bookingMode" />
            </div>
            <BookingSessionPicker v-if="bookingMode === 'scheduled'" v-model="selectedSession" :sessions="sessions" compact />
            <p v-else class="text-sm text-ink-600">Thợ gần bạn đang rảnh sẽ tới trong khoảng 2 giờ.</p>

            <button v-if="!noteOpen && !customerNote" type="button" class="min-h-11 text-sm font-semibold text-brand-700 hover:underline" data-testid="customer-note-open" @click="noteOpen = true">+ Thêm ghi chú cho thợ</button>
            <div v-else class="space-y-1.5">
              <label for="customer-note" class="block text-sm font-medium text-ink-800">Ghi chú cho thợ <span class="font-normal text-ink-500">(không bắt buộc)</span></label>
              <textarea
                id="customer-note"
                v-model="customerNote"
                rows="2"
                maxlength="1000"
                placeholder="Ví dụ: gọi trước khi tới, nhà trong hẻm, gửi xe ở đâu…"
                class="w-full rounded-xl border border-ink-300 bg-white px-3.5 py-2.5 text-base focus:border-brand-600 focus:outline-none sm:text-sm"
                data-testid="customer-note"
              />
            </div>
          </section>
        </div>

        <BookingSummary
          :service-name="visitSummaryDevices?.length ? `${visitSummaryDevices.length} thiết bị` : selectedService?.name ?? (extraDevices.length ? `${extraDevices.length} thiết bị đã lưu` : null)"
          :device-text="deviceSummaryText"
          :schedule-text="scheduleSummaryText"
          :address-text="selectedAddress ? addressLine(selectedAddress) : null"
          :price="visitSummaryPrice"
          :devices="visitSummaryDevices"
          :cta-label="assisted ? 'Xem lại đơn' : 'Xác nhận đơn'"
          cta-testid="step2-next"
          back-label="Quay lại"
          @next="goToNextStepFrom2"
          @back="step = isAiFlow ? 3 : 1"
        />
      </div>
      <!-- Step 3: conversation with the assistant before booking -->
      <div v-else-if="step === 3" key="step-3" ref="aiBookingPanel" class="mx-auto flex w-full max-w-6xl min-h-0 flex-col gap-3 rounded-[var(--radius-lg)] border border-ink-200 bg-white p-3 shadow-[var(--shadow-e1)] sm:p-5" :style="{ height: aiBookingHeight ? `${aiBookingHeight}px` : '72dvh' }" data-testid="ai-booking-panel">
        <BookingNoticeBanner
          v-if="pendingVisitLimitReached"
          id="pending-limit-banner"
          variant="warning"
          title="Bạn đã đạt giới hạn yêu cầu đang chờ"
          :description="pendingLimitMessage || 'Bạn đang có 2 lượt sửa chữa chờ kỹ thuật viên nhận. Hãy xem các yêu cầu hiện tại hoặc hủy một yêu cầu trước khi đặt tiếp.'"
          :primary-cta="{ label: 'Xem yêu cầu đang chờ', onClick: handleViewPendingRequests }"
          :secondary-cta="{ label: 'Để sau', onClick: handleDismissPendingLimit }"
          data-testid="booking-pending-limit-banner-ai"
        />
          <div class="flex items-start justify-between gap-3">
            <div>
              <h2 class="text-xl font-bold tracking-tight text-ink-900 sm:text-2xl">Trò chuyện với trợ lý AI</h2>
              <p class="mt-1 hidden sm:block text-sm text-ink-600 text-pretty">
                Bạn có thể hỏi thêm, gửi ảnh hoặc đổi dịch vụ trước khi đặt lịch.
              </p>
            </div>
            <button
              type="button"
              class="inline-flex shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] px-3 py-2 text-sm text-ink-600 hover:bg-ink-50 disabled:opacity-40"
              :disabled="aiConversation.turnCount.value === 0 && !aiConversation.isThinking.value"
              aria-label="Bắt đầu phiên mới"
              data-testid="ai-restart"
              @click="restartAiConversation"
            >
              <RotateCcw :size="15" />
              <span class="hidden whitespace-nowrap sm:inline">Phiên mới</span>
            </button>
          </div>

          <div class="grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-3 lg:grid-cols-[minmax(0,1fr)_17rem] lg:grid-rows-1" data-testid="ai-booking-workspace">
            <div class="order-last min-h-0 min-w-0 overflow-hidden rounded-[var(--radius-md)] border border-ink-200 lg:order-first" data-testid="ai-booking-chat">
              <AiConversationThread :conversation="aiConversation" placeholder="Trả lời trợ lý hoặc hỏi thêm..." />
            </div>
            <aside class="min-w-0 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain" aria-label="Dịch vụ sẽ đặt">
              <button type="button" class="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-ink-200 bg-ink-50 px-3 text-sm font-semibold text-ink-900 focus-visible:outline-2 focus-visible:outline-brand-600 lg:hidden" :aria-expanded="aiServicesOpen" aria-controls="ai-booking-services" data-testid="ai-services-toggle" @click="aiServicesOpen = !aiServicesOpen">
                <span>{{ aiBooksVisit ? `${aiChosenDevices.length} thiết bị` : '1 thiết bị' }} · Dịch vụ sẽ đặt</span>
                <span class="text-brand-700">{{ aiServicesOpen ? 'Thu gọn' : 'Xem/đổi' }}</span>
              </button>
              <div id="ai-booking-services" class="space-y-3 lg:block" :class="{ hidden: !aiServicesOpen }">
                <h3 class="hidden px-3 pt-3 text-base font-semibold text-ink-900 lg:block">Dịch vụ sẽ đặt</h3>
                <div
                  v-if="aiBooksVisit"
                  class="space-y-2 bg-ink-50 p-3 text-sm"
                  data-testid="ai-visit-services"
                >
                  <p class="text-ink-600">Dịch vụ sẽ đặt cho {{ aiChosenDevices.length }} thiết bị:</p>
                  <ul class="space-y-1.5">
                    <li
                      v-for="(device, index) in aiChosenDevices"
                      :key="device.deviceType"
                      class="flex min-w-0 items-center gap-2"
                      :data-testid="`ai-visit-service-${index}`"
                    >
                      <span class="min-w-0 flex-1">
                        <span class="block text-sm text-ink-600">Máy {{ index + 1 }} · {{ device.nameVi }}</span>
                        <span class="block break-words font-semibold text-ink-900">{{ device.service?.nameVi }}</span>
                      </span>
                      <select
                        class="min-h-11 w-20 shrink-0 rounded-[var(--radius-sm)] border border-ink-200 bg-white px-2 text-sm text-ink-700 disabled:opacity-40"
                        :aria-label="`Đổi dịch vụ cho máy ${index + 1}: ${device.nameVi}`"
                        :disabled="aiConversation.isThinking.value"
                        :data-testid="`ai-visit-service-change-${index}`"
                        value=""
                        @change="chooseAiDeviceService(device.deviceType, ($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''"
                      >
                        <option value="" disabled hidden>Đổi</option>
                        <option v-for="srv in allServices" :key="srv.id" :value="srv.id">{{ srv.categoryName }} · {{ srv.name }}</option>
                      </select>
                    </li>
                  </ul>
                  <button
                    type="button"
                    class="min-h-11 text-sm text-ink-600 underline underline-offset-2 hover:text-ink-700"
                    data-testid="ai-book-one-only"
                    @click="bookOneAiDevice"
                  >
                    Chỉ đặt {{ aiChosenDevices[0]?.nameVi.toLowerCase() }}
                  </button>
                </div>
                <template v-else>
                <div
                  v-if="aiSuggested && aiSuggestsOtherService && aiSuggestedServiceExists && selectedServiceId && !aiConversation.isThinking.value"
                  class="flex flex-wrap items-center gap-3 border border-brand-100 rounded-xl bg-brand-50 px-3.5 py-2.5"
                  data-testid="ai-suggested-service"
                >
                  <div class="min-w-0 flex-1">
                    <p class="text-xs font-semibold text-brand-700">Trợ lý gợi ý dịch vụ</p>
                    <p class="text-sm font-semibold text-ink-900">{{ aiSuggested.nameVi }}</p>
                  </div>
                  <button
                    type="button"
                    class="whitespace-nowrap rounded-[var(--radius-sm)] bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700"
                    data-testid="ai-use-suggested"
                    @click="useSuggestedService"
                  >
                    Đổi sang dịch vụ này
                  </button>
                </div>
                <div class="space-y-2 bg-ink-50 p-3 text-sm" data-testid="ai-current-service">
                  <div v-if="selectedService" class="flex min-w-0 items-center gap-2">
                    <span class="whitespace-nowrap text-ink-600">Dịch vụ sẽ đặt:</span>
                    <span class="min-w-0 break-words font-semibold text-ink-900">{{ selectedService.name }}</span>
                  </div>
                  <p v-else-if="aiConversation.turnCount.value > 0 && !aiConversation.isThinking.value" class="text-warning-800" data-testid="ai-pick-service-hint">Chọn dịch vụ ở ô bên dưới để đặt thợ.</p>
                  <p v-else class="text-ink-600">Trợ lý sẽ chọn dịch vụ phù hợp sau khi chẩn đoán.</p>
                  <label
                    v-if="aiConversation.turnCount.value > 0 && !aiConversation.isThinking.value"
                    class="flex flex-col items-start gap-2 text-ink-600"
                  >
                    <span class="whitespace-nowrap">Đổi dịch vụ khác:</span>
                    <select
                      class="min-h-11 w-full min-w-0 rounded-[var(--radius-sm)] border border-ink-200 bg-white px-2 text-sm text-ink-900"
                      data-testid="ai-manual-service"
                      :value="selectedServiceId"
                      @change="chooseService(($event.target as HTMLSelectElement).value)"
                    >
                      <option value="" disabled>Chọn dịch vụ</option>
                      <option v-for="srv in aiServiceOptions" :key="srv.id" :value="srv.id">{{ srv.categoryName }} · {{ srv.name }}</option>
                    </select>
                  </label>
                  <button
                    v-if="aiServiceListNarrowed && aiConversation.turnCount.value > 0 && !aiConversation.isThinking.value"
                    type="button"
                    class="min-h-11 text-sm text-ink-600 underline underline-offset-2 hover:text-ink-700"
                    data-testid="ai-show-all-services"
                    @click="aiShowAllServices = true"
                  >
                    Xem tất cả dịch vụ
                  </button>
                  <button
                    v-if="aiBookOneOnly && aiChosenDevices.length >= 2"
                    type="button"
                    class="min-h-11 text-sm text-ink-600 underline underline-offset-2 hover:text-ink-700"
                    data-testid="ai-book-all"
                    @click="aiBookOneOnly = false"
                  >
                    Đặt cả {{ aiChosenDevices.length }} thiết bị trợ lý đã tư vấn
                  </button>
                </div>
                </template>
              </div>
            </aside>
          </div>
          <div class="flex items-center justify-between gap-3 shrink-0 border-t border-ink-200 pt-3">
            <FhButton variant="ghost" size="md" @click="step = 1">
              <ArrowLeft :size="15" class="mr-1.5" /> Quay lại
            </FhButton>
            <FhButton variant="primary" size="md" :disabled="aiConversation.isThinking.value || (!selectedServiceId && !aiBooksVisit)" data-testid="ai-continue" @click="leaveAiStep">
              Đặt thợ ngay <ArrowRight :size="15" class="ml-1.5" />
            </FhButton>
          </div>
      </div>

      <!-- Step 4: one last look, then send. -->
      <div v-else-if="step === 4" key="step-4" class="mx-auto w-full max-w-3xl space-y-4">
        <h2 class="text-xl font-bold tracking-tight text-ink-900 sm:text-2xl">Kiểm tra lần cuối</h2>

        <BookingNoticeBanner
          v-if="areaPausedMessage"
          variant="warning"
          title="Khu vực đang tạm dừng nhận đơn"
          :description="areaPausedMessage"
          :primary-cta="{ label: 'Chọn địa chỉ khác', onClick: chooseAnotherAddress }"
          data-testid="booking-area-paused"
        />

        <BookingNoticeBanner
          v-if="pendingVisitLimitReached"
          id="pending-limit-banner"
          variant="warning"
          title="Bạn đã đạt giới hạn yêu cầu đang chờ"
          :description="pendingLimitMessage || 'Bạn đang có 2 lượt sửa chữa chờ kỹ thuật viên nhận. Hãy xem các yêu cầu hiện tại hoặc hủy một yêu cầu trước khi đặt tiếp.'"
          :primary-cta="{ label: 'Xem yêu cầu đang chờ', onClick: handleViewPendingRequests }"
          :secondary-cta="{ label: 'Để sau', onClick: handleDismissPendingLimit }"
          data-testid="booking-pending-limit-banner"
        />

        <dl v-if="aiSessionId && aiRecap" data-testid="ai-recap" class="space-y-2 rounded-2xl border border-ink-200 bg-white p-5 text-sm">
          <div v-if="aiRecap.device" class="flex gap-4"><dt class="w-28 shrink-0 text-ink-500">Thiết bị</dt><dd class="text-ink-900">{{ aiRecap.device }}</dd></div>
          <div v-if="aiRecap.faults.length" class="flex gap-4"><dt class="w-28 shrink-0 text-ink-500">Có thể là</dt><dd class="text-ink-900">{{ aiRecap.faults.join(', ') }}</dd></div>
          <div v-if="aiRecap.told.length" class="flex gap-4">
            <dt class="w-28 shrink-0 text-ink-500">Bạn đã cho biết</dt>
            <dd class="text-ink-900"><ul class="space-y-0.5" data-testid="ai-recap-told"><li v-for="line in aiRecap.told" :key="line" class="text-pretty">{{ line }}</li></ul></dd>
          </div>
        </dl>
        <p v-if="aiSessionId" data-testid="ai-summary-note" class="rounded-xl border border-warning-200 bg-warning-50 px-3.5 py-2.5 text-xs text-warning-900">
          Đã đính kèm tóm tắt trao đổi AI cho kỹ thuật viên.
        </p>

        <section
          v-if="visitEnabled && !isAiFlow && extraDevices.length > 0"
          class="space-y-3 rounded-2xl border border-ink-200 bg-white px-4 py-4 text-sm sm:px-6"
          data-testid="visit-devices"
        >
          <div class="flex items-baseline justify-between gap-3">
            <h3 class="font-semibold text-ink-900">Thiết bị trong lượt</h3>
            <span class="whitespace-nowrap text-ink-500">{{ visitDeviceCount }}/{{ visitDeviceLimit }} thiết bị</span>
          </div>
          <TransitionGroup v-if="reviewDevices.length" tag="ol" name="fh-list" class="divide-y divide-ink-100">
            <li v-for="(device, index) in reviewDevices" :key="device.key" class="space-y-2.5 py-4 first:pt-0 last:pb-0" :data-testid="`visit-review-device-${index}`">
              <div class="flex items-start gap-3.5">
                <span class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-ink-100 bg-ink-50 p-1.5">
                  <img
                    :src="device.artworkUrl"
                    alt=""
                    loading="lazy"
                    aria-hidden="true"
                    :data-testid="`visit-review-artwork-${index}`"
                    class="h-full w-full object-contain"
                  />
                </span>
                <div class="min-w-0 flex-1">
                  <p class="break-words text-sm sm:text-base font-semibold leading-snug text-ink-900 text-pretty">Máy {{ index + 1 }} · {{ device.serviceName }}</p>
                  <p v-if="device.deviceText" class="mt-0.5 text-xs sm:text-sm text-ink-600 text-pretty">{{ device.deviceText }}</p>
                  <p class="mt-1 text-sm text-ink-600 font-num">Tiền công<template v-if="device.price.kind === 'range'"> tham khảo</template>: <span class="font-medium text-ink-800">{{ priceTextOf(device.price) }}</span></p>
                </div>
                <div class="flex shrink-0 justify-end gap-1">
                  <button type="button" class="min-h-11 min-w-11 rounded-lg px-2 text-sm font-semibold text-brand-700 hover:bg-brand-50 enabled:active:scale-[0.96] motion-reduce:enabled:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 transition-[background-color,transform] duration-150 ease-out" :aria-label="`Sửa máy ${index + 1}: ${device.serviceName}`" :data-testid="device.savedKey ? `visit-device-edit-${index}` : 'visit-current-device-edit'" @click="device.savedKey ? editSavedDevice(device.savedKey) : step = 1">Sửa</button>
                  <button v-if="device.savedKey" type="button" class="min-h-11 min-w-11 rounded-lg px-2 text-sm font-semibold text-danger-700 hover:bg-danger-50 enabled:active:scale-[0.96] motion-reduce:enabled:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger-600 transition-[background-color,transform] duration-150 ease-out" :aria-label="`Bỏ máy ${index + 1}: ${device.serviceName}`" :data-testid="`visit-device-remove-${index}`" @click="removeExtraDevice(device.savedKey)">Bỏ</button>
                </div>
              </div>
              <p class="break-words whitespace-pre-line text-sm text-ink-700 text-pretty sm:pl-[3.875rem]">{{ device.description }}</p>
              <div v-if="device.photos.length" class="flex flex-wrap gap-2 sm:pl-[3.875rem]" :aria-label="`Ảnh máy ${index + 1}`">
                <img v-for="(photo, photoIndex) in device.photos" :key="photo.localId" :src="photo.previewUrl" :alt="`Ảnh ${photoIndex + 1} của máy ${index + 1}`" class="h-12 w-12 rounded-lg border border-ink-200 object-cover" />
              </div>
            </li>
          </TransitionGroup>
          <Transition name="fh-fade-slide">
            <div v-if="recentlyRemovedDevice" class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ink-50 px-3 py-2" role="status">
              <span>Đã bỏ một thiết bị.</span>
              <button type="button" class="min-h-11 font-semibold text-brand-700 hover:underline" data-testid="visit-device-undo" @click="undoRemoveExtraDevice">Hoàn tác</button>
            </div>
          </Transition>
          <FhButton v-if="canAddDevice" variant="secondary" size="md" :disabled="loading" data-testid="visit-add-device" @click="selectedServiceId ? addAnotherDevice() : step = 1">
            <Plus :size="16" class="mr-1.5" /> Thêm thiết bị khác
          </FhButton>
          <div v-else class="flex flex-wrap items-center justify-between gap-x-3 border-t border-ink-100 pt-2" data-testid="visit-device-limit">
            <p class="text-ink-700">Đã đủ {{ visitDeviceLimit }}/{{ visitDeviceLimit }} thiết bị.</p>
            <FhButton variant="ghost" size="md" :disabled="loading" data-testid="visit-review-consultation" @click="step = 1; openVisitConsultation()">Liên hệ FixHome hỗ trợ</FhButton>
          </div>
        </section>

        <section class="overflow-hidden divide-y divide-ink-100 rounded-2xl border border-ink-200 bg-white text-sm" data-testid="booking-review">
          <div class="relative overflow-hidden bg-gradient-to-r from-white via-white to-brand-50/85 px-5 py-3.5 sm:px-6 flex items-center justify-between gap-3">
            <h3 class="relative z-10 font-semibold text-ink-900">{{ extraDevices.length ? 'Lịch và địa chỉ chung' : 'Thông tin đặt lịch' }}</h3>
            <img
              :src="'/images/ui/detail-order-home.png'"
              alt=""
              aria-hidden="true"
              data-testid="booking-review-artwork"
              class="h-14 w-16 sm:h-16 sm:w-20 object-contain select-none pointer-events-none shrink-0"
              loading="lazy"
            />
          </div>
          <div v-if="selectedServiceId && !extraDevices.length" class="flex gap-4 px-5 py-4 sm:px-6">
            <span class="w-24 shrink-0 text-ink-500 sm:w-28">{{ extraDevices.length ? `Máy ${extraDevices.length + 1}` : 'Dịch vụ' }}</span>
            <div class="min-w-0 flex-1">
              <p class="font-medium text-ink-900">{{ selectedService?.name }}<span v-if="(isFixedPrice || assisted) && quantity > 1" class="text-ink-500"> × {{ quantity }}</span></p>
              <p v-if="deviceSummaryText" class="text-ink-500" data-testid="confirm-v2-scope">{{ deviceSummaryText }}</p>
            </div>
            <button type="button" class="min-h-11 min-w-11 self-start rounded-lg px-2 font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600" :data-testid="extraDevices.length ? 'visit-current-device-edit' : undefined" @click="step = 1">{{ extraDevices.length ? `Sửa máy ${extraDevices.length + 1}` : 'Sửa' }}</button>
          </div>
          <div v-if="selectedServiceId && !extraDevices.length && bookingDescription" class="flex gap-4 px-5 py-4 sm:px-6">
            <span class="w-24 shrink-0 text-ink-500 sm:w-28">Tình trạng</span>
            <p class="min-w-0 flex-1 whitespace-pre-line text-ink-900 text-pretty wrap-anywhere" data-testid="confirm-description">{{ bookingDescription }}</p>
            <button v-if="!isAiFlow" type="button" class="min-h-11 min-w-11 self-start rounded-lg px-2 font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600" @click="step = 1">Sửa</button>
          </div>
          <div v-if="selectedServiceId && !extraDevices.length && uploadedPhotos.length" class="flex gap-4 px-5 py-4 sm:px-6">
            <span class="w-24 shrink-0 text-ink-500 sm:w-28">Ảnh</span>
            <div class="flex flex-wrap gap-2">
              <img v-for="photo in uploadedPhotos" :key="photo.localId" :src="photo.previewUrl" alt="Ảnh thiết bị" class="h-14 w-14 rounded-lg object-cover" />
            </div>
          </div>
          <div class="booking-review-common flex gap-4 px-4 py-4 sm:px-6">
            <span class="w-24 shrink-0 text-ink-500 sm:w-28">Lịch hẹn</span>
            <p class="min-w-0 flex-1 font-medium text-ink-900">{{ formattedScheduleDisplay }}</p>
            <button type="button" class="min-h-11 min-w-11 self-start rounded-lg px-2 font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600" @click="step = 2">Sửa</button>
          </div>
          <div class="booking-review-common flex gap-4 px-4 py-4 sm:px-6">
            <span class="w-24 shrink-0 text-ink-500 sm:w-28">Địa chỉ</span>
            <div class="min-w-0 flex-1">
              <p class="font-medium text-ink-900">{{ selectedAddress?.label || 'Địa chỉ' }}</p>
              <p class="break-words text-ink-600">{{ selectedAddress ? addressLine(selectedAddress) : '' }}</p>
            </div>
            <button type="button" class="min-h-11 min-w-11 self-start rounded-lg px-2 font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600" @click="step = 2">Sửa</button>
          </div>
        </section>

        <section v-if="assisted" class="space-y-2.5 rounded-2xl border border-ink-200 bg-white px-5 py-4 text-sm sm:px-6" aria-live="polite" :aria-busy="assisted.pricing.value" data-testid="assisted-price">
          <h3 class="font-semibold text-ink-900">Chi phí dự kiến</h3>
          <p v-if="assisted.pricing.value" class="text-ink-600">Đang tính giá…</p>
          <div v-else-if="assisted.priceError.value" role="alert" class="flex flex-wrap items-center justify-between gap-3 text-danger-700" data-testid="assisted-price-error">
            <span>{{ assisted.priceError.value }}</span>
            <FhButton variant="secondary" size="sm" @click="priceAssistedDraft">Thử lại</FhButton>
          </div>
          <template v-else-if="assisted.quote.value">
            <div v-if="assisted.changedLines.value" role="alert" class="rounded-xl border border-warning-200 bg-warning-50 p-3 text-warning-900" data-testid="assisted-price-changed">
              <p class="font-medium">Giá đã thay đổi. Chưa đặt lịch; hãy xem giá mới và xác nhận lại.</p>
              <ul v-if="assisted.changedLines.value.length" class="mt-1 space-y-0.5">
                <li v-for="line in assisted.changedLines.value" :key="line.name" class="font-num">{{ line.name }}: {{ line.from }} → {{ line.to }}</li>
              </ul>
            </div>
            <ul class="space-y-1" data-testid="assisted-price-lines">
              <li v-for="line in assisted.quote.value.lines" :key="`${line.serviceId}:${line.variantCode}`" class="flex flex-wrap justify-between gap-x-4">
                <span class="text-ink-700">{{ customerLineName(line) }}</span><span class="font-semibold text-ink-900 font-num">{{ customerLineValue(line) }}</span>
              </li>
            </ul>
            <p class="text-xs leading-relaxed text-ink-500">Tiền công, chưa gồm linh kiện hoặc phát sinh. Thợ báo giá và bạn duyệt trước khi làm.</p>
            <ul v-if="assisted.problems.value.length" role="alert" class="space-y-1 text-danger-700" data-testid="assisted-problems">
              <li v-for="problem in assisted.problems.value" :key="problem">{{ problem }}</li>
            </ul>
          </template>
        </section>

        <section v-else-if="selectedServiceId && extraDevices.length === 0" class="overflow-hidden rounded-2xl border border-ink-200 bg-white text-sm" data-testid="booking-review-price">
          <div class="flex items-center justify-between gap-3 border-b border-ink-100 bg-gradient-to-r from-white via-white to-brand-50/85 px-5 py-3 sm:px-6">
            <h3 class="font-semibold text-ink-900">Chi phí dự kiến</h3>
            <img
              :src="'/images/ui/card-quote-checklist.png'"
              alt=""
              aria-hidden="true"
              data-testid="booking-review-price-artwork"
              class="h-14 w-14 sm:h-16 sm:w-16 object-contain select-none pointer-events-none shrink-0"
              loading="lazy"
            />
          </div>
          <div class="space-y-2.5 px-5 py-4 sm:px-6">
          <div v-if="summaryPrice.kind === 'firm'" class="flex justify-between gap-4" data-testid="confirm-v2-price">
            <span class="text-ink-700">Tiền công</span>
            <span class="font-semibold text-ink-900 font-num"><FhMoney :amount="summaryPrice.amount" /></span>
          </div>
          <div v-else-if="summaryPrice.kind === 'range'" class="flex justify-between gap-4" data-testid="confirm-v2-range">
            <span class="text-ink-700">Tiền công tham khảo</span>
            <span class="font-semibold text-ink-900 font-num"><FhMoney :amount="summaryPrice.min" /> – <FhMoney :amount="summaryPrice.max" /></span>
          </div>
          <div v-else class="flex justify-between gap-4">
            <span class="text-ink-700">Tiền công</span>
            <span class="text-ink-900">{{ summaryPrice.kind === 'survey' && summaryPrice.from ? `Tham khảo ${formatMoney(summaryPrice.from)}` : 'Thợ báo giá tại nhà' }}</span>
          </div>
          <template v-if="summaryPrice.kind === 'firm'">
            <div class="h-px bg-ink-100"></div>
            <div class="flex items-baseline justify-between gap-4" data-testid="confirm-v2-price-note">
              <span class="font-semibold text-ink-900">Tạm tính</span>
              <span class="text-2xl font-semibold text-brand-700 font-num"><FhMoney :amount="summaryPrice.amount" /></span>
            </div>
          </template>
          <p v-if="summaryPrice.kind === 'firm'" class="text-xs leading-relaxed text-ink-500" data-testid="confirm-fixed-price-scope">
            Chưa gồm linh kiện hoặc phát sinh ngoài phạm vi (kỹ thuật viên sẽ báo giá và bạn duyệt trước khi làm).
          </p>
          <p v-else class="text-xs text-ink-500" data-testid="confirm-v2-range-note">Kỹ thuật viên kiểm tra tại nhà và gửi báo giá để bạn duyệt trước khi sửa.</p>
          </div>
        </section>

        <div v-if="chatAttachmentSummary" class="space-y-2 rounded-2xl border border-ink-200 bg-white px-5 py-4 text-sm sm:px-6" data-testid="confirm-attachments">
          <div class="flex items-center justify-between gap-3">
            <span class="text-ink-500">Gửi kèm cho kỹ thuật viên</span>
            <span class="whitespace-nowrap text-right font-semibold text-ink-900">{{ chatAttachmentSummary }}</span>
          </div>
          <ul v-if="chatItems.length" class="space-y-1.5">
            <li
              v-for="item in chatItems"
              :key="item.id"
              class="flex items-center gap-3 rounded-xl border px-3 py-2 text-xs"
              :class="item.state === 'failed' ? 'border-danger-200 bg-danger-50' : 'border-ink-200 bg-ink-50'"
              :data-testid="item.kind === 'video' ? 'confirm-video' : 'confirm-photo'"
              :data-state="item.state"
            >
              <img v-if="item.kind === 'image' && item.dataUrl" :src="item.dataUrl" alt="" class="h-9 w-9 shrink-0 rounded-lg object-cover" />
              <span v-else class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ink-900 text-white"><Play :size="14" /></span>
              <div class="min-w-0 flex-1">
                <p class="truncate font-semibold text-ink-800">{{ chatItemLabel(item) }}</p>
                <p :class="item.state === 'failed' ? 'text-danger-700' : item.state === 'done' ? 'text-success-700' : 'text-ink-500'">{{ chatItemStatus(item) }}</p>
                <div v-if="item.state === 'uploading' || item.state === 'preparing'" class="mt-1 h-1 overflow-hidden rounded-full bg-ink-200">
                  <div class="h-full bg-brand-500 transition-[width] duration-300" :style="{ width: chatPercent(item.state === 'preparing' ? item.video?.progress ?? 0 : item.progress) }"></div>
                </div>
              </div>
              <button v-if="item.state === 'failed'" type="button" class="shrink-0 rounded-lg px-2 py-1 font-semibold text-brand-700 hover:bg-brand-50" data-testid="confirm-attachment-retry" @click="aiConversation.retryUpload(item.id)">Thử lại</button>
              <button type="button" class="shrink-0 rounded-lg px-2 py-1 font-semibold text-danger-700 hover:bg-danger-50" data-testid="confirm-attachment-remove" @click="aiConversation.removeAttachment(item.id)">Bỏ</button>
            </li>
          </ul>
          <p v-if="chatPhotosLeftOut > 0" class="text-xs text-warning-700" data-testid="confirm-photos-left-out">Đã đủ 5 ảnh nên {{ chatPhotosLeftOut }} ảnh gửi trong trò chuyện không kèm theo.</p>
          <p v-if="chatUploads.busy > 0" class="text-xs text-ink-500">Ảnh, video vẫn đang gửi cho thợ. Mạng yếu thì có thể mất vài phút, bạn có thể bấm Bỏ để đặt thợ không kèm.</p>
        </div>

        <section v-if="visitGrouping && extraDevices.length" class="overflow-hidden rounded-2xl border border-ink-200 bg-white text-sm" data-testid="visit-review-price">
          <div class="flex items-center justify-between gap-3 border-b border-ink-100 bg-gradient-to-r from-white via-white to-brand-50/85 px-5 py-3 sm:px-6">
            <h3 class="font-semibold text-ink-900">Chi phí dự kiến</h3>
            <img
              :src="'/images/ui/card-quote-checklist.png'"
              alt=""
              aria-hidden="true"
              data-testid="visit-review-price-artwork"
              class="h-14 w-14 sm:h-16 sm:w-16 object-contain select-none pointer-events-none shrink-0"
              loading="lazy"
            />
          </div>
          <div class="space-y-2 px-5 py-4 sm:px-6">
          <div v-if="visitSummaryPrice.kind === 'firm'" class="flex flex-wrap items-baseline justify-between gap-2">
            <span class="font-semibold text-ink-900">Tổng tiền công đã xác định</span>
            <span class="text-lg font-semibold text-brand-700 font-num"><FhMoney :amount="visitSummaryPrice.amount" /></span>
          </div>
          <div v-else-if="visitSummaryPrice.kind === 'range'" class="flex flex-wrap items-baseline justify-between gap-2">
            <span class="font-semibold text-ink-900">Tổng tiền công tham khảo</span>
            <span class="font-semibold text-ink-900 font-num"><FhMoney :amount="visitSummaryPrice.min" /> – <FhMoney :amount="visitSummaryPrice.max" /></span>
          </div>
          <div v-else-if="visitSummaryPrice.kind === 'partial'" class="flex flex-wrap items-baseline justify-between gap-2">
            <span class="font-semibold text-ink-900">Tiền công đã xác định</span>
            <span class="font-semibold text-ink-900 font-num"><FhMoney :amount="visitSummaryPrice.confirmedTotal" /></span>
          </div>
          <div v-else class="flex items-baseline justify-between gap-4">
            <span class="font-semibold text-ink-900">Tiền công</span>
            <span class="text-ink-700">Thợ báo giá tại nhà</span>
          </div>
          <p v-if="visitSummaryPrice.kind === 'partial'" class="text-sm font-medium text-warning-800">+ {{ visitSummaryPrice.unresolvedCount }} máy chờ khảo sát báo giá.</p>
          <p class="text-xs leading-relaxed text-ink-500">Chưa gồm linh kiện hoặc phát sinh (thợ báo giá và bạn duyệt trước khi sửa).</p>
          </div>
        </section>

        <section v-if="showInspectionFee" class="space-y-3 rounded-2xl border border-ink-200 bg-white px-5 py-4 text-sm sm:px-6" aria-labelledby="inspection-fee-title" data-testid="inspection-fee-consent">
          <p v-if="inspectionPolicyLoading" role="status" class="text-ink-600" data-testid="inspection-fee-loading">Đang tải phí kiểm tra…</p>
          <div v-else-if="inspectionPolicyFailed" role="alert" class="flex flex-wrap items-center justify-between gap-3 text-danger-800" data-testid="inspection-fee-error">
            <p>Chưa tải được phí kiểm tra. Vui lòng thử lại.</p>
            <FhButton variant="secondary" size="sm" data-testid="inspection-fee-retry" @click="loadInspectionPolicy">Thử lại</FhButton>
          </div>
          <template v-else-if="showInspectionFee && inspectionPolicy">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <h3 id="inspection-fee-title" class="font-semibold text-ink-900">Phí kiểm tra</h3>
              <span class="font-semibold text-ink-900 font-num" data-testid="inspection-fee-amount"><FhMoney :amount="inspectionPolicy.amountVnd" /> / lượt</span>
            </div>
            <ul class="list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-600">
              <li>Phí kiểm tra chỉ áp dụng khi bạn từ chối báo giá sau khi Kỹ thuật viên đã đến kiểm tra, và được thanh toán qua hóa đơn FixHome.</li>
              <li>Nếu bạn đồng ý sửa, phí nằm trong tiền công.</li>
              <li>Không áp dụng ưu đãi.</li>
            </ul>
            <p v-if="inspectionNotice" role="alert" class="rounded-lg border border-warning-200 bg-warning-50 p-2.5 text-warning-900" data-testid="inspection-fee-notice">{{ inspectionNotice }}</p>
            <label class="flex min-h-11 cursor-pointer items-start gap-3">
              <input v-model="inspectionConsentChecked" type="checkbox" :disabled="loading" class="mt-1 h-4 w-4 shrink-0 accent-brand-600 focus-visible:ring-2 focus-visible:ring-brand-600" data-testid="inspection-fee-agree" @change="inspectionNotice = ''" />
              <span class="text-ink-800">Tôi đã đọc và đồng ý phí kiểm tra</span>
            </label>
          </template>
        </section>

        <p v-if="guarantee.contactNotice.value" class="text-xs leading-relaxed text-ink-600" data-testid="booking-contact-note">Kỹ thuật viên được mời có thể gọi hoặc nhắn tin để xác nhận lịch với bạn.</p>

        <BookingGuaranteeChoice :state="guarantee" :disabled="loading || submitOutcomeUnknown" />

        <p v-if="assisted?.error.value" role="alert" class="rounded-xl border border-danger-200 bg-danger-50 p-4 text-sm text-danger-800" data-testid="assisted-error">{{ assisted.error.value }}</p>

        <div v-if="submitOutcomeUnknown" role="alert" class="flex items-start gap-3 rounded-xl border border-warning-200 bg-warning-50 p-4 text-sm text-warning-900" data-testid="booking-submit-unknown">
          <AlertTriangle :size="18" class="mt-0.5 shrink-0 text-warning-600" />
          <div class="min-w-0 flex-1">
            <p v-if="pendingDraftSubmit">Chưa xác nhận được kết quả. Thử lại sẽ dùng đúng bản nháp và yêu cầu đã gửi trước đó.</p>
            <p v-else>Chưa xác nhận được kết quả gửi yêu cầu. Vì hệ thống có thể đã ghi nhận, FixHome không tự gửi lại. Bạn kiểm tra mục <router-link to="/app/orders" class="font-bold underline">Đơn của tôi</router-link> trước; nếu chưa có, tải lại trang rồi đặt lại.</p>
          </div>
          <FhButton v-if="pendingDraftSubmit" variant="secondary" size="sm" :loading="loading" :disabled="loading" data-testid="booking-draft-submit-retry" @click="retrySavedDraftSubmit">Thử lại cùng yêu cầu</FhButton>
        </div>

        <div class="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
          <FhButton variant="ghost" size="md" @click="step = 2"><ArrowLeft :size="15" class="mr-1.5" /> Quay lại</FhButton>
          <FhButton
            variant="primary"
            size="lg"
            class="w-full px-3 text-sm sm:w-auto sm:px-8 sm:text-base"
            :loading="loading"
            :disabled="loading || submitOutcomeUnknown || assistedBlocksConfirm || inspectionBlocksSubmit || guarantee.blocksSubmit.value || chatUploads.busy > 0 || chatUploads.failed > 0 || visitDeviceCount > visitDeviceLimit || (selectedServiceId ? !isCatalogV2PreviewReady : extraDevices.length < 2)"
            data-testid="booking-submit"
            @click="createAndFindTech"
          >
            <template v-if="chatUploads.busy > 0">Đang gửi ảnh, video cho thợ {{ Math.round(chatUploads.progress * 100) }}%</template>
            <template v-else-if="assisted">{{ assistedConfirmLabel }}</template>
            <template v-else>{{ visitGrouping && visitDeviceCount >= 2 ? `Tìm kỹ thuật viên · ${visitDeviceCount} thiết bị` : 'Tìm kỹ thuật viên' }}</template>
          </FhButton>
        </div>
      </div>
    </Transition>

    <!-- Full service description. Teleported, so it is never nested inside the
         card button that opened it; opening it never changes the selection. -->
    <ServiceDetailsDialog
      :open="!!detailsServiceId"
      :service="detailsService"
      :selected="isDetailsSelected"
      :category-name="detailsCategoryName"
      @close="closeServiceDetails"
      @confirm="chooseServiceFromDetails"
    />
    <FhConfirmDialog
      :open="confirmDiscardDraftOpen"
      :loading="draftBusy"
      :danger="true"
      title="Huỷ bản nháp đặt lịch?"
      consequence="Thông tin đã lưu trong bản nháp sẽ bị xoá và không thể khôi phục."
      confirm-text="Huỷ bản nháp"
      cancel-text="Giữ lại"
      @confirm="discardBookingDraft"
      @cancel="confirmDiscardDraftOpen = false"
    />
  </div>
</template>

<style scoped>
/* This panel already reserves the bottom navigation via useFillViewport.
   The layout's normal page padding would add a second, empty page scroller. */
:global([data-testid="customer-layout-main"]:has([data-testid="ai-booking-panel"])) { padding-bottom: 0; }
.wizard-step-enter-active,
.wizard-step-leave-active { transition: all 0.22s cubic-bezier(0.25, 1, 0.5, 1); }
.wizard-step-enter-from { opacity: 0; transform: translateY(6px); }
.wizard-step-leave-to { opacity: 0; transform: translateY(-6px); }
.fade-slide-enter-active,
.fade-slide-leave-active { transition: all 0.2s cubic-bezier(0.25, 1, 0.5, 1); }
.fade-slide-enter-from,
.fade-slide-leave-to { opacity: 0; transform: translateY(-6px); }
.booking-step1-grid--catalog { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; }
.booking-request-configuration { scroll-margin-top: 6rem; }
.booking-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; align-items: start; }
@media (max-width: 639px) {
  .booking-review-common { display: grid; grid-template-columns: minmax(0, 1fr) 44px; column-gap: 12px; row-gap: 4px; }
  .booking-review-common > :first-child { width: auto; }
  .booking-review-common > :nth-child(2) { grid-column: 1; }
  .booking-review-common > button { grid-column: 2; grid-row: 1 / span 2; }
}
@media (min-width: 1024px) {
  .booking-layout { grid-template-columns: minmax(0, 1fr) 22rem; gap: 32px; }
}
.booking-step1-grid--catalog :deep([data-testid="booking-device-details"] label > span) { min-height: 44px; }
@media (min-width: 1100px) {
  .booking-step1-grid--catalog { grid-template-columns: minmax(0, 42fr) minmax(0, 58fr); align-items: start; gap: 24px; }
}
@media (prefers-reduced-motion: reduce) {
  .wizard-step-enter-active, .wizard-step-leave-active, .fade-slide-enter-active, .fade-slide-leave-active { transition: none; }
}
</style>
