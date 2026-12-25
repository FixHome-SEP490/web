<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  AlertTriangle,
  Award,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Droplets,
  FileText,
  Loader2,
  Mail,
  Phone,
  Plug,
  RotateCcw,
  Search,
  ShieldAlert,
  Snowflake,
  Tv,
  Wrench,
  X,
  XCircle,
} from 'lucide-vue-next';
import { FhButton, FhConfirmDialog, FhStatusPill } from '../../../components';
import ConsoleLoadError from '../../../components/console/ConsoleLoadError.vue';
import ConsolePagination from '../../../components/console/ConsolePagination.vue';
import ConsoleStatCard from '../../../components/console/ConsoleStatCard.vue';
import ConsoleTitleArtwork from '../../../components/console/ConsoleTitleArtwork.vue';
import ConsoleMoreMenu from '../../../components/console/ConsoleMoreMenu.vue';
import ConsoleMenuItem from '../../../components/console/ConsoleMenuItem.vue';
import { CONSOLE_LOAD_ERROR, consoleTextarea } from '../../../components/console/console-ui';
import { reviewStageLabel } from '../../../components/console/console-labels';
import { FORBIDDEN, SESSION_EXPIRED, userFacingError } from '../../../utils/user-facing-error';
import { vnDateTimeString } from '../../../utils/vn-time';
import { adminVerificationsApi, type TechnicianVerification } from '../../../api/admin-verifications.api';
import {
  adminOfficeVisitsApi,
  type ProfileReviewDetail,
  type ProfileReviewSummary,
  type ProfileReviewRow,
  type ReviewMode,
  type ReviewStage,
} from '../../../api/admin-office-visits.api';
import ProfileSkillGroups from '../../../components/console/ProfileSkillGroups.vue';
import StaffSupplementalEvidencePanel from '../../../components/console/StaffSupplementalEvidencePanel.vue';
import { useCanDecideReview } from '../../../composables/useCanDecideReview';
import { useDialogFocus } from '../../../composables/useDialogFocus';
import { useAuthStore } from '../../../stores/auth';
import { useQueryChoice } from '../../../composables/useQueryState';
import { getHttpStatus, type StaffKycRequestScope } from '../../../api/client';

const router = useRouter();
const route = useRoute();
const canDecide = useCanDecideReview();
const auth = useAuthStore();

// Duyệt hồ sơ cuối: thợ đã được xác nhận danh tính và (sau khi gặp trực tiếp) admin kiểm bằng cấp, xác nhận cấp độ rồi duyệt.
const PROFILE_REVIEW_LIST_LIMIT = 200;
const rows = ref<ProfileReviewRow[]>([]);
/** F09: the page the server sent (whole queue filtered there); null when the server answered the old array. */
const serverPage = ref<{ total: number; totalPages: number; complete: boolean } | null>(null);
const isListCapped = computed(() => !serverPage.value && rows.value.length >= PROFILE_REVIEW_LIST_LIMIT);
const loading = ref(true);
const loadError = ref('');
const error = ref('');
const successMessage = ref('');
const busy = ref(false);

/**
 * V6 WEB-02: one rule for each card, from the stage the server derived (never guessed from the visit). The count, the
 * filter a card applies and the "chờ duyệt" badge (server: stage profile_review) all use it. Other stages count
 * only in the total.
 */
type ReviewCard = 'WAITING_BOOKING' | 'BOOKED' | 'WAITING_SKILL';
const CARD_STAGE: Record<ReviewCard, ReviewStage> = {
  WAITING_BOOKING: 'visit_required',
  BOOKED: 'visit_scheduled',
  WAITING_SKILL: 'profile_review',
};
const inCard = (row: ProfileReviewRow, card: ReviewCard) => row.stage === CARD_STAGE[card];
/**
 * V6: the cards count the whole queue from `/summary` (same stage rule as the rows). A failed or `unavailable`
 * summary reads "Chưa tải được", never 0. The total falls back to the unfiltered list only: its own length, or "200+".
 */
const summary = ref<ProfileReviewSummary | 'error' | null>(null);
const COUNT_UNAVAILABLE = 'Chưa tải được';
const cardCount = (card: ReviewCard): number | string => {
  const value = summary.value;
  if (value === null) return '';
  return value !== 'error' && value.state === 'ok' ? value.stages[CARD_STAGE[card]] ?? 0 : COUNT_UNAVAILABLE;
};
const stats = computed(() => {
  const value = summary.value;
  let total: number | string = COUNT_UNAVAILABLE;
  if (value === null) total = '';
  else if (value !== 'error' && value.state === 'ok') total = value.total;
  else if (listStage.value === null && !loadError.value && !loading.value) {
    total = isListCapped.value ? `${PROFILE_REVIEW_LIST_LIMIT}+` : rows.value.length;
  }
  return {
    total,
    waitingBooking: cardCount('WAITING_BOOKING'),
    booked: cardCount('BOOKED'),
    waitingSkillApproval: cardCount('WAITING_SKILL'),
  };
});
const summaryLoading = computed(() => summary.value === null);

// Search and filters
const searchQuery = ref('');
const stageFilter = ref<'ALL' | ReviewStage>('ALL');
const appointmentFilter = ref<'ALL' | 'HAS_VISIT' | 'NO_VISIT'>('ALL');
// The card is kept in the address (?card=), so a counter link opens the same rule and Back keeps it.
const activeCardFilter = useQueryChoice<'ALL' | ReviewCard>('card', ['ALL', 'WAITING_BOOKING', 'BOOKED', 'WAITING_SKILL'], 'ALL');

const hasFilters = computed(
  () =>
    Boolean(searchQuery.value.trim()) ||
    stageFilter.value !== 'ALL' ||
    appointmentFilter.value !== 'ALL' ||
    activeCardFilter.value !== 'ALL',
);

const resetFilters = () => {
  searchQuery.value = '';
  stageFilter.value = 'ALL';
  appointmentFilter.value = 'ALL';
  activeCardFilter.value = 'ALL';
  page.value = 1;
};

const filterByCard = (type: 'ALL' | 'WAITING_BOOKING' | 'BOOKED' | 'WAITING_SKILL') => {
  if (type === 'ALL' || activeCardFilter.value === type) {
    activeCardFilter.value = 'ALL';
    stageFilter.value = 'ALL';
    appointmentFilter.value = 'ALL';
  } else {
    // A card is its own rule: the dropdowns are cleared so the rows match the card's number exactly.
    activeCardFilter.value = type;
    stageFilter.value = 'ALL';
    appointmentFilter.value = 'ALL';
  }
  page.value = 1;
};

const filteredRows = computed(() => {
  if (serverPage.value) {
    // F09: card, stage, search and the visit filter were applied by the server; the same visit rule is kept here
    // so a row never shows under the wrong filter.
    return rows.value.filter((r) =>
      appointmentFilter.value === 'HAS_VISIT' ? !!r.visit : appointmentFilter.value === 'NO_VISIT' ? !r.visit : true);
  }
  const q = searchQuery.value.trim().toLowerCase();
  return rows.value.filter((r) => {
    // Card active filter: the same rule as its count.
    if (activeCardFilter.value !== 'ALL' && !inCard(r, activeCardFilter.value)) return false;

    // Dropdown Stage filter
    if (stageFilter.value !== 'ALL' && r.stage !== stageFilter.value) return false;

    // Dropdown Appointment filter
    if (appointmentFilter.value === 'HAS_VISIT' && !r.visit) return false;
    if (appointmentFilter.value === 'NO_VISIT' && r.visit) return false;

    // Search query
    if (!q) return true;
    return [r.fullName, r.phoneNumber, r.email, r.visit?.officeName].some((v) =>
      String(v ?? '').toLowerCase().includes(q),
    );
  });
});

// Pagination
const page = ref(1);
const pageSize = ref(10);
const totalPages = computed(() =>
  serverPage.value ? Math.max(1, serverPage.value.totalPages) : Math.max(1, Math.ceil(filteredRows.value.length / pageSize.value)));
/** Rows across every page for the footer; "≥ n" when the server could not count past its cap. */
const listTotalText = computed(() => {
  if (!serverPage.value) return String(filteredRows.value.length);
  return serverPage.value.complete ? String(serverPage.value.total) : `≥ ${serverPage.value.total}`;
});
const paginatedRows = computed(() => {
  if (serverPage.value) return filteredRows.value;
  const start = (page.value - 1) * pageSize.value;
  return filteredRows.value.slice(start, start + pageSize.value);
});

// Choosing a dropdown leaves the card: what is shown is then the dropdowns' rule, and no card claims its number.
watch([stageFilter, appointmentFilter], ([stage, appointment]) => {
  if (activeCardFilter.value !== 'ALL' && (stage !== 'ALL' || appointment !== 'ALL')) activeCardFilter.value = 'ALL';
  page.value = 1;
});

// F09: the search is asked of the server after a short pause; a late answer for an older search is dropped.
const appliedSearch = ref('');
let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(searchQuery, (value) => {
  if (!serverPage.value) page.value = 1; // old list: filtered here at once
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    appliedSearch.value = value.trim().slice(0, 100);
  }, 300);
});

/** V6: a card or a stage chosen in the dropdown is asked of the server, so the rows cover the whole queue. */
const requestedStage = computed<ReviewStage | null>(() =>
  activeCardFilter.value !== 'ALL' ? CARD_STAGE[activeCardFilter.value] : stageFilter.value !== 'ALL' ? stageFilter.value : null);
/** F09: the visit filter is asked of the server too (an old array answer is still filtered on this page). */
const requestedHasVisit = computed<boolean | undefined>(() =>
  appointmentFilter.value === 'HAS_VISIT' ? true : appointmentFilter.value === 'NO_VISIT' ? false : undefined);
/** The stage the rows on screen were read for (null: the unfiltered first 200). */
const listStage = ref<ReviewStage | null>(null);
let listRun = 0;
let summaryRun = 0;
const loadList = async () => {
  const own = ++listRun;
  const stage = requestedStage.value;
  loading.value = true;
  loadError.value = '';
  try {
    const result = await adminOfficeVisitsApi.listReviewsPage({
      page: page.value,
      limit: pageSize.value,
      ...(stage ? { stage } : {}),
      ...(appliedSearch.value ? { search: appliedSearch.value } : {}),
      ...(requestedHasVisit.value !== undefined ? { hasVisit: requestedHasVisit.value } : {}),
    });
    if (own !== listRun) return; // a newer filter asked again; this answer is for an old one
    if (result.paged) {
      rows.value = result.rows;
      serverPage.value = { total: result.total, totalPages: result.totalPages, complete: result.complete };
    } else {
      // A server without paging: the old first 200, filtered and paged on this screen.
      rows.value = result.rows.slice(0, PROFILE_REVIEW_LIST_LIMIT);
      serverPage.value = null;
    }
    listStage.value = stage;
  } catch (reason) {
    if (own !== listRun) return;
    rows.value = [];
    serverPage.value = null;
    listStage.value = stage;
    loadError.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (own === listRun) loading.value = false;
  }
};
const loadSummary = async () => {
  const own = ++summaryRun;
  try {
    const result = await adminOfficeVisitsApi.reviewSummary();
    if (own === summaryRun) summary.value = result;
  } catch {
    if (own === summaryRun) summary.value = 'error';
  }
};
const load = async () => {
  await Promise.all([loadList(), loadSummary()]);
};
/** Back to page 1 and read again; with server pages the page watcher does the read. */
function reloadFromFirstPage() {
  if (serverPage.value && page.value !== 1) {
    page.value = 1;
    return;
  }
  page.value = 1;
  void loadList();
}
watch([requestedStage, requestedHasVisit], reloadFromFirstPage);
watch(appliedSearch, () => {
  if (serverPage.value || loading.value) reloadFromFirstPage();
});
// F09: with server pages, each page is read from the server (past the old 200 rows).
watch(page, (next, previous) => {
  if (next !== previous && serverPage.value) void loadList();
});
onMounted(() => {
  void load();
  // V4b W2: "Việc cần làm" opens the exact profile (?technicianId=). A read only; the server checks access again.
  const linked = route?.query?.technicianId;
  if (typeof linked === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(linked)) void openDetail(linked);
});

const stageTone = (stage: ReviewStage | null) =>
  stage === 'profile_review' ? 'PENDING_APPROVAL' : stage === 'visit_blocked' || stage === 'profile_rejected' ? 'REJECTED' : 'PENDING';

const formatTime = (value: string | null | undefined) => (value ? vnDateTimeString(new Date(value)) : '—');

const formatAppointmentDate = (dateStr: string) => {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${hours}:${minutes}, ${day}/${month}/${year}`;
};

const getInitials = (name?: string | null): string => {
  if (!name) return 'KT';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'KT';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  if (parts[0].toUpperCase() === 'QA') return 'QA';
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

const getSkillIcon = (name: string) => {
  const s = name.toLowerCase();
  if (s.includes('lạnh') || s.includes('điều hòa') || s.includes('tủ lạnh')) return Snowflake;
  if (s.includes('nước') || s.includes('ống') || s.includes('bồn')) return Droplets;
  if (s.includes('thiết bị') || s.includes('gia dụng') || s.includes('bếp') || s.includes('lò')) return Tv;
  if (s.includes('điện') || s.includes('dây')) return Plug;
  return Wrench;
};

const getPrimarySkill = (row: ProfileReviewRow) => {
  const explicit = (row as unknown as { primarySkill?: string }).primarySkill ||
    (row as unknown as { skills?: Array<{ serviceName?: string }> }).skills?.[0]?.serviceName;
  if (explicit) {
    return { name: explicit, icon: getSkillIcon(explicit) };
  }
  return { name: 'Hồ sơ kỹ thuật', icon: Wrench };
};

const getStageDotTone = (stage: ReviewStage | null) => {
  if (stage === 'visit_scheduled' || stage === 'approved') return 'bg-emerald-500';
  if (stage === 'profile_review') return 'bg-blue-500';
  if (stage === 'profile_rejected' || stage === 'visit_blocked' || stage === 'identity_rejected') return 'bg-rose-500';
  return 'bg-amber-500';
};

// V6: the row says the same group as the cards (stage only), so a row never reads as a group it is not counted in.
const getProfileStatusBadge = (row: ProfileReviewRow) => {
  if (row.stage === 'profile_review') {
    return {
      label: 'Chờ duyệt kỹ năng',
      tone: 'blue' as const,
      icon: Award,
    };
  }
  if (row.stage === 'visit_scheduled') {
    return {
      label: 'Đã xác nhận lịch',
      tone: 'emerald' as const,
      icon: CheckCircle2,
    };
  }
  if (row.stage === 'profile_rejected') {
    return {
      label: 'Hồ sơ bị từ chối',
      tone: 'rose' as const,
      icon: XCircle,
    };
  }
  if (row.stage === 'visit_blocked') {
    return {
      label: 'Bị khóa đặt lịch',
      tone: 'rose' as const,
      icon: AlertTriangle,
    };
  }
  if (row.stage === 'approved') {
    return {
      label: 'Đã duyệt',
      tone: 'emerald' as const,
      icon: CheckCircle2,
    };
  }
  return {
    label: row.stage === 'visit_required' ? 'Chờ đặt lịch' : reviewStageLabel(row.stage),
    tone: 'amber' as const,
    icon: ShieldAlert,
  };
};

const statusBadgeClasses = (tone: 'amber' | 'blue' | 'emerald' | 'rose') => {
  switch (tone) {
    case 'blue':
      return 'border border-blue-200 bg-blue-50 text-blue-700';
    case 'emerald':
      return 'border border-emerald-200 bg-emerald-50 text-emerald-700';
    case 'rose':
      return 'border border-rose-200 bg-rose-50 text-rose-700';
    case 'amber':
    default:
      return 'border border-amber-200 bg-amber-50 text-amber-700';
  }
};

const goToOfficeVisits = () => {
  void router?.push('/console/office-visits');
};

const copyToClipboard = async (text: string, label: string) => {
  try {
    await navigator.clipboard.writeText(text);
    successMessage.value = `Đã sao chép ${label}.`;
    setTimeout(() => {
      if (successMessage.value.includes(label)) successMessage.value = '';
    }, 3000);
  } catch {
    error.value = `Không thể sao chép ${label}.`;
  }
};

// ---- Chi tiết hồ sơ & Sửa lỗi Loading riêng theo từng dòng ----
const detail = ref<ProfileReviewDetail | null>(null);
const profileReviewDialog = ref<HTMLElement | null>(null);
const { onDialogKeydown: onProfileReviewKeydown } = useDialogFocus(
  profileReviewDialog,
  () => !!detail.value,
  () => { closeDetail(); },
);
const verificationRecord = ref<TechnicianVerification | null>(null);
const loadingProfileId = ref<string | null>(null);
let latestDetailRequestId = 0;
let detailRequestController: AbortController | null = null;
let reviewActionSequence = 0;
let activeReviewAction: number | null = null;
/** Drawer or staff-session changes retire an in-flight mutation so its result cannot touch the new screen. */
const detachReviewAction = () => {
  activeReviewAction = null;
  busy.value = false;
};

const decisions = reactive<Record<string, { level: string; approved: boolean; reason: string }>>({});
const showReasonErrors = ref(false);

// Internal staff drafts belong to one dossier and one staff session; never carry them into another decision.
const showModeReason = ref(false);
const modeReason = ref('');
const modeReasonError = ref('');
const showReject = ref(false);
const rejectReason = ref('');
const rejectError = ref('');
/** Dossier + review attempt the open internal drafts were written for; null while no draft dialog was opened. */
const draftScope = ref<string | null>(null);
const reviewDraftScope = (value: Pick<ProfileReviewDetail, 'technicianId' | 'reviewToken'>) =>
  `${value.technicianId}|${value.reviewToken ?? ''}`;
/** A draft or dialog is only live for the review token it was opened on; a rotated token hides and drops it. */
const draftsCurrent = computed(() => !!detail.value && draftScope.value === reviewDraftScope(detail.value));
const resetReviewTransientState = () => {
  draftScope.value = null;
  showModeReason.value = false;
  modeReason.value = '';
  modeReasonError.value = '';
  showReject.value = false;
  rejectReason.value = '';
  rejectError.value = '';
  // A save success belongs to the dossier/session that produced it; drop it before another one is shown.
  successMessage.value = '';
};
const cancelModeReason = () => {
  showModeReason.value = false;
  modeReason.value = '';
  modeReasonError.value = '';
};
const cancelReject = () => {
  showReject.value = false;
  rejectReason.value = '';
  rejectError.value = '';
};
const openReject = () => {
  if (!detail.value) return;
  rejectReason.value = '';
  rejectError.value = '';
  draftScope.value = reviewDraftScope(detail.value);
  showReject.value = true;
};
/** Drops internal drafts when the dossier or its review token is no longer the one they were written for. */
const dropStaleDrafts = (next: Pick<ProfileReviewDetail, 'technicianId' | 'reviewToken'> | null) => {
  if (draftScope.value !== null && (!next || draftScope.value !== reviewDraftScope(next))) resetReviewTransientState();
};
const changeDecisions = (ids: string[], patch: Partial<{ level: string; approved: boolean; reason: string }>) => {
  for (const id of ids) if (decisions[id]) Object.assign(decisions[id], patch);
};

// Only skills of the current application can be decided; a skill the technician removed stays visible as history.
const activeSkills = computed(() => (detail.value?.skills ?? []).filter((skill) => skill.isActive !== false));
const inactiveSkills = computed(() => (detail.value?.skills ?? []).filter((skill) => skill.isActive === false));

/** How the current attempt is verified; the field is absent when the backend still runs the legacy visit-only flow. */
const hasReviewModeField = computed(() => detail.value !== null && detail.value.reviewMode !== undefined);
const modeCapableStage = computed(() =>
  !!detail.value?.stage && ['visit_required', 'visit_scheduled', 'visit_blocked', 'profile_review'].includes(detail.value.stage),
);
const canChooseMode = computed(() =>
  canDecide.value && hasReviewModeField.value && modeCapableStage.value && !busy.value && !!detail.value?.reviewToken,
);
/** Release gate: absent/false capability must not offer an online start, whatever the screen renders. */
const canStartOnlineReview = computed(() => detail.value?.onlineReviewEnabled === true);
const ONLINE_REVIEW_UNAVAILABLE =
  'Xác minh trực tuyến chưa khả dụng cho hồ sơ này. Vui lòng dùng hình thức gặp trực tiếp tại trụ sở.';
/** A backend that sends review modes always sends the attempt token; legacy responses need neither. */
const hasRequiredReviewToken = computed(() => detail.value?.reviewMode === undefined || !!detail.value?.reviewToken);
const REVIEW_TOKEN_MISSING = 'Hồ sơ chưa có mã xét duyệt hiện hành, vui lòng tải lại hồ sơ.';
const reviewModeLabel = (mode?: ReviewMode | null) =>
  mode === 'online' ? 'Xác minh trực tuyến' : mode === 'in_person' ? 'Gặp trực tiếp tại trụ sở' : 'Chưa chọn hình thức';
/** The shared stage label is visit-based; an online attempt has no meeting to wait for. */
const reviewStageDisplayLabel = (stage: ReviewStage | null, mode?: ReviewMode | null) =>
  stage === 'profile_review' && mode === 'online' ? 'Chờ duyệt hồ sơ trực tuyến' : reviewStageLabel(stage);

const missingRequirements = computed<string[] | null | undefined>(() => detail.value?.missingRequirements);
const blockingRequirements = computed(() => missingRequirements.value ?? []);
const canApprove = computed(
  () => detail.value?.stage === 'profile_review' && blockingRequirements.value.length === 0,
);

// Stable backend codes; an unknown code never reaches the screen raw.
const MISSING_REQUIREMENT_LABELS: Record<string, string> = {
  profile_not_submitted: 'Hồ sơ chưa gửi',
  identity_not_verified: 'Xác minh danh tính',
  date_of_birth_missing: 'Ngày sinh',
  gender_missing: 'Giới tính',
  citizen_id_missing: 'Số CCCD',
  address_missing: 'Địa chỉ',
  service_area_missing: 'Khu vực phục vụ',
  active_skill_missing: 'Kỹ năng đăng ký',
  dob: 'Ngày sinh',
  date_of_birth: 'Ngày sinh',
  'date-of-birth': 'Ngày sinh',
  gender: 'Giới tính',
  citizen_id: 'Số CCCD',
  citizen_id_number: 'Số CCCD',
  'citizen-id': 'Số CCCD',
  cccd: 'Số CCCD',
  address: 'Địa chỉ',
  full_address: 'Địa chỉ',
  'full-address': 'Địa chỉ',
  service_area: 'Khu vực phục vụ',
  service_areas: 'Khu vực phục vụ',
  'service-area': 'Khu vực phục vụ',
  skills: 'Kỹ năng đăng ký',
  active_skills: 'Kỹ năng đăng ký',
  'active-skills': 'Kỹ năng đăng ký',
  identity_verification: 'Xác minh danh tính',
  identity_verified: 'Xác minh danh tính',
  'identity-verification': 'Xác minh danh tính',
  kyc: 'Xác minh danh tính',
  kyc_verified: 'Xác minh danh tính',
  profile_submitted: 'Hồ sơ đã gửi',
  'profile-submitted': 'Hồ sơ đã gửi',
};
const missingRequirementLabel = (code: string) =>
  MISSING_REQUIREMENT_LABELS[String(code ?? '').trim().toLowerCase()] ?? 'Thông tin bắt buộc chưa đầy đủ';

const identityStatusLabel = computed(() => {
  const status = String(verificationRecord.value?.status ?? '').toUpperCase();
  if (status === 'VERIFIED') return 'Danh tính đã xác nhận';
  if (status === 'PENDING') return 'Đang chờ xác minh danh tính';
  if (status === 'REJECTED') return 'Danh tính bị từ chối';
  return 'Chưa có kết quả xác minh danh tính';
});
const canUploadSupplementalEvidence = computed(() =>
  canDecide.value &&
  !!verificationRecord.value &&
  ['PENDING', 'VERIFIED'].includes(verificationRecord.value.status),
);

// `isCurrentAttempt === false` marks an earlier attempt: it stays in the history but is never the current appointment or
// attendance. A backend that does not send the flag keeps the legacy display (every visit counts as current).
const currentAttemptVisits = computed(() => (detail.value?.visits ?? []).filter((v) => v.isCurrentAttempt !== false));
const attendedVisit = computed(() => currentAttemptVisits.value.find((v) => v.status === 'attended') ?? null);
const scheduledVisit = computed(() => currentAttemptVisits.value.find((v) => v.status === 'scheduled') ?? null);
/** Any open appointment, even one of an earlier attempt, blocks switching to online (no cancel); it is never changed here. */
const openScheduledVisit = computed(() => detail.value?.visits?.find((v) => v.status === 'scheduled') ?? null);
const visitHistory = computed(() =>
  [...(detail.value?.visits ?? [])].sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime()),
);
const maskCitizenId = (value: string | null | undefined) => {
  if (!value) return 'Chưa có dữ liệu';
  return `••••${value.length > 4 ? value.slice(-4) : ''}`;
};
const maskedCitizenId = computed(() => maskCitizenId(detail.value?.technician.citizenIdNumber));
const visitStatusLabel = (status: string) => ({
  scheduled: 'Đã đặt lịch',
  attended: 'Đã có mặt',
  missed: 'Vắng mặt',
  cancelled: 'Đã hủy',
}[status] ?? 'Trạng thái chưa xác định');

const closeDetail = () => {
  latestDetailRequestId += 1;
  detailRequestController?.abort();
  detailRequestController = null;
  detail.value = null;
  verificationRecord.value = null;
  loadingProfileId.value = null;
  detachReviewAction();
  resetReviewTransientState();
  for (const key of Object.keys(decisions)) delete decisions[key];
  showReasonErrors.value = false;
};

const openDetail = async (technicianId: string) => {
  // Ngăn chặn duplicate call khi click liên tục
  if (loadingProfileId.value === technicianId) return;

  const previousTechnicianId = detail.value?.technicianId ?? null;
  detailRequestController?.abort();
  detachReviewAction();
  if (previousTechnicianId !== technicianId) resetReviewTransientState();
  const controller = new AbortController();
  detailRequestController = controller;
  const accessToken = auth.token;
  const userId = auth.user?.id;
  const role = String(auth.userRole ?? '').toUpperCase();
  if (!accessToken || !userId || !['ADMIN', 'SERVICE_MANAGER'].includes(role)) {
    closeDetail();
    return;
  }

  const currentRequestId = ++latestDetailRequestId;
  loadingProfileId.value = technicianId;
  detail.value = null;
  verificationRecord.value = null;
  error.value = '';

  try {
    const data = await adminOfficeVisitsApi.getReview(technicianId, { accessToken, signal: controller.signal });
    // Nếu người dùng đã chuyển sang hồ sơ khác thì không ghi đè dữ liệu cũ
    if (
      currentRequestId !== latestDetailRequestId || auth.token !== accessToken || auth.user?.id !== userId ||
      String(auth.userRole ?? '').toUpperCase() !== role
    ) return;

    for (const key of Object.keys(decisions)) delete decisions[key];
    showReasonErrors.value = false;
    dropStaleDrafts(data);
    for (const skill of data.skills) {
      if (skill.isActive === false) continue;
      decisions[skill.id] = { level: skill.level, approved: true, reason: '' };
    }
    detail.value = data;
    if (data.verificationId) {
      try {
        const verification = await adminVerificationsApi.getVerification(data.verificationId, { accessToken, signal: controller.signal });
        if (
          currentRequestId !== latestDetailRequestId || auth.token !== accessToken || auth.user?.id !== userId ||
          String(auth.userRole ?? '').toUpperCase() !== role
        ) return;
        if (verification.id === data.verificationId) verificationRecord.value = verification;
      } catch (reason) {
        // Keep the legacy staff documents visible but do not enable upload without a current KYC status.
        if ([401, 403].includes(getHttpStatus(reason) ?? 0) && currentRequestId === latestDetailRequestId) {
          closeDetail();
          return;
        }
      }
    }
  } catch (reason) {
    if (currentRequestId === latestDetailRequestId) {
      error.value = userFacingError(reason, 'Chưa mở được hồ sơ, vui lòng thử lại.');
    }
  } finally {
    if (currentRequestId === latestDetailRequestId) {
      loadingProfileId.value = null;
    }
    // Keep the drawer's controller alive: review mutations reuse its signal, and closing the
    // drawer, switching profile or switching account still aborts the whole session.
  }
};

watch(
  () => [auth.token, auth.user?.id, auth.userRole] as const,
  () => {
    latestDetailRequestId += 1;
    detailRequestController?.abort();
    detailRequestController = null;
    detail.value = null;
    verificationRecord.value = null;
    loadingProfileId.value = null;
    detachReviewAction();
    resetReviewTransientState();
  },
  { flush: 'sync' },
);

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer);
  latestDetailRequestId += 1;
  detailRequestController?.abort();
  detailRequestController = null;
  detachReviewAction();
});

const refreshDetail = async () => {
  if (detail.value) await openDetail(detail.value.technicianId);
  await load();
};

type ReviewActionContext = {
  generation: number;
  technicianId: string;
  accessToken: string;
  userId: string;
  role: string;
  signal: AbortSignal;
};

/** Captures the drawer generation, target dossier, staff actor and abort signal a mutation acts on. */
const currentReviewAction = (technicianId: string): ReviewActionContext | undefined => {
  const accessToken = auth.token;
  const userId = auth.user?.id;
  const role = String(auth.userRole ?? '').toUpperCase();
  if (!accessToken || !userId || !['ADMIN', 'SERVICE_MANAGER'].includes(role) || !detailRequestController) return undefined;
  if (detail.value?.technicianId !== technicianId) return undefined;
  return { generation: latestDetailRequestId, technicianId, accessToken, userId, role, signal: detailRequestController.signal };
};

const scopeOf = (context: ReviewActionContext): StaffKycRequestScope => ({
  accessToken: context.accessToken,
  signal: context.signal,
});

const isSameReviewStaff = (context: ReviewActionContext) =>
  auth.token === context.accessToken &&
  auth.user?.id === context.userId &&
  String(auth.userRole ?? '').toUpperCase() === context.role;

const isSameReviewActor = (context: ReviewActionContext) =>
  isSameReviewStaff(context) && !context.signal.aborted;

/** The mutation still owns the open drawer, the same staff session and the same dossier. */
const isCurrentReviewAction = (context: ReviewActionContext) =>
  isSameReviewActor(context) &&
  latestDetailRequestId === context.generation &&
  detail.value?.technicianId === context.technicianId;

/** Runs a drawer mutation; a 409 reloads the drawer and never resubmits the failed action by itself. */
const act = async (
  task: () => Promise<unknown>,
  success: string,
  fallback: string,
  context: ReviewActionContext,
  options: { closeOnSuccess?: boolean } = {},
): Promise<boolean> => {
  if (busy.value) return false;
  const actionId = ++reviewActionSequence;
  activeReviewAction = actionId;
  busy.value = true;
  error.value = '';
  successMessage.value = '';
  try {
    await task();
    // A canceled or superseded request never closes, reloads or notifies the drawer that replaced it.
    if (!isCurrentReviewAction(context)) return false;
    if (options.closeOnSuccess) closeDetail();
    else await openDetail(context.technicianId);
    // V6 WEB-01: the drawer generation after the reload. Opening another dossier or closing the drawer while the list
    // reloads moves it on, and then this result is never shown, neither in that dossier nor on the list.
    const settled = latestDetailRequestId;
    await load();
    // The reload intentionally aborts the old signal, so only the staff session and target are checked again.
    if (!isSameReviewStaff(context) || latestDetailRequestId !== settled) return false;
    if (options.closeOnSuccess ? detail.value !== null : detail.value?.technicianId !== context.technicianId) return false;
    successMessage.value = success;
    return true;
  } catch (reason) {
    if (!isCurrentReviewAction(context)) return false;
    const status = getHttpStatus(reason);
    if (status === 401) {
      // The current staff session is gone: close this sensitive drawer, abort its requests and drop every local draft.
      // No refresh, retry or session change here; a stale 401 was ignored above.
      closeDetail();
      error.value = SESSION_EXPIRED;
      return false;
    }
    if (status === 403) {
      // This write may be a role-specific permission, not an expired session: keep the drawer and say so.
      error.value = FORBIDDEN;
      return false;
    }
    if (status === 409) {
      await refreshDetail();
      if (!isSameReviewStaff(context) || detail.value?.technicianId !== context.technicianId) return false;
      error.value = 'Hồ sơ đã thay đổi hoặc còn việc cần xử lý. Đã tải lại dữ liệu mới nhất; vui lòng kiểm tra lại trước khi tiếp tục.';
    } else {
      error.value = userFacingError(reason, fallback);
    }
    return false;
  } finally {
    // An older completion must not clear the busy state owned by a newer action.
    if (activeReviewAction === actionId) {
      activeReviewAction = null;
      busy.value = false;
    }
  }
};

const reopen = () => {
  if (!detail.value) return;
  if (!hasRequiredReviewToken.value) {
    error.value = REVIEW_TOKEN_MISSING;
    return;
  }
  const technicianId = detail.value.technicianId;
  const expectedReviewToken = detail.value.reviewToken;
  const context = currentReviewAction(technicianId);
  if (!context) {
    error.value = SESSION_EXPIRED;
    return;
  }
  return act(
    () => adminOfficeVisitsApi.reopenReview(technicianId, { expectedReviewToken, scope: scopeOf(context) }),
    'Đã mở lại hồ sơ để xét duyệt lại.',
    'Chưa mở lại được hồ sơ.',
    context,
  );
};

const approve = async () => {
  if (!detail.value || busy.value) return;
  const technicianId = detail.value.technicianId;
  if (blockingRequirements.value.length > 0) {
    error.value = 'Hồ sơ còn thông tin bắt buộc chưa đầy đủ, chưa thể duyệt.';
    return;
  }
  if (!hasRequiredReviewToken.value) {
    error.value = REVIEW_TOKEN_MISSING;
    return;
  }
  const reviewableSkills = activeSkills.value;
  if (reviewableSkills.length === 0) {
    error.value = 'Hồ sơ chưa có kỹ năng đang đăng ký để duyệt.';
    return;
  }
  const skills = reviewableSkills.map((s) => {
    const decision = decisions[s.id] ?? { level: s.level, approved: true, reason: '' };
    const payload: {
      skillId: string;
      level: string;
      approved: boolean;
      reason?: string;
      expectedSkillReviewVersion?: string;
    } = {
      skillId: s.id,
      level: decision.level,
      approved: decision.approved,
      reason: decision.approved ? undefined : decision.reason.trim(),
    };
    if (s.reviewVersion !== undefined && s.reviewVersion !== null) payload.expectedSkillReviewVersion = s.reviewVersion;
    return payload;
  });
  if (skills.some((s) => !s.approved && (s.reason?.length ?? 0) < 5)) {
    showReasonErrors.value = true;
    error.value = 'Ghi lý do (ít nhất 5 ký tự) cho mỗi kỹ năng chưa xác nhận.';
    return;
  }
  const context = currentReviewAction(technicianId);
  if (!context) {
    error.value = SESSION_EXPIRED;
    return;
  }
  const expectedReviewToken = detail.value.reviewToken;
  error.value = '';
  await act(
    () => adminOfficeVisitsApi.approveReview(technicianId, skills, { expectedReviewToken, scope: scopeOf(context) }),
    detail.value?.reviewMode === 'online'
      ? 'Đã duyệt hồ sơ xác minh trực tuyến.'
      : 'Đã duyệt hồ sơ.',
    'Chưa duyệt được hồ sơ, vui lòng thử lại.',
    context,
    { closeOnSuccess: true },
  );
};

// ---- Hình thức xác minh: trực tuyến hoặc gặp trực tiếp ----

const chooseOnlineMode = async () => {
  if (!detail.value || busy.value) return;
  // Re-read the capability here: a stale screen must never start an online attempt on a backend that disabled it.
  if (!canStartOnlineReview.value) {
    error.value = ONLINE_REVIEW_UNAVAILABLE;
    return;
  }
  if (openScheduledVisit.value) {
    error.value = 'Hồ sơ đang có lịch hẹn trụ sở chưa xử lý. Vui lòng xử lý lịch hẹn trước khi chuyển sang xác minh trực tuyến.';
    return;
  }
  const technicianId = detail.value.technicianId;
  const expectedReviewToken = detail.value.reviewToken;
  if (!expectedReviewToken) {
    error.value = REVIEW_TOKEN_MISSING;
    return;
  }
  const context = currentReviewAction(technicianId);
  if (!context) {
    error.value = SESSION_EXPIRED;
    return;
  }
  await act(
    () => adminOfficeVisitsApi.setReviewMode(technicianId, { mode: 'online', expectedReviewToken }, scopeOf(context)),
    'Đã chọn xác minh trực tuyến cho hồ sơ này.',
    'Chưa lưu được hình thức xác minh.',
    context,
  );
};

const openModeReason = () => {
  if (!detail.value) return;
  modeReasonError.value = '';
  if (!draftsCurrent.value) modeReason.value = '';
  draftScope.value = reviewDraftScope(detail.value);
  showModeReason.value = true;
};

const confirmInPersonMode = async () => {
  if (!detail.value || busy.value) return;
  if (!draftsCurrent.value) {
    cancelModeReason();
    return;
  }
  const reason = modeReason.value.trim();
  if (reason.length < 5) {
    modeReasonError.value = 'Vui lòng nhập lý do cần gặp trực tiếp (ít nhất 5 ký tự).';
    return;
  }
  if (reason.length > 500) {
    modeReasonError.value = 'Lý do tối đa 500 ký tự.';
    return;
  }
  const technicianId = detail.value.technicianId;
  const expectedReviewToken = detail.value.reviewToken;
  if (!expectedReviewToken) {
    error.value = REVIEW_TOKEN_MISSING;
    return;
  }
  const context = currentReviewAction(technicianId);
  if (!context) {
    error.value = SESSION_EXPIRED;
    return;
  }
  showModeReason.value = false;
  const saved = await act(
    () => adminOfficeVisitsApi.setReviewMode(technicianId, { mode: 'in_person', reason, expectedReviewToken }, scopeOf(context)),
    'Đã lưu hình thức gặp trực tiếp tại trụ sở.',
    'Chưa lưu được hình thức xác minh.',
    context,
  );
  if (saved) modeReason.value = '';
};

// ---- Từ chối ----
const confirmReject = async () => {
  if (!detail.value) return;
  if (!draftsCurrent.value) {
    cancelReject();
    return;
  }
  if (rejectReason.value.trim().length < 5) {
    rejectError.value = 'Vui lòng nhập lý do từ chối (ít nhất 5 ký tự).';
    return;
  }
  const technicianId = detail.value.technicianId;
  const reason = rejectReason.value.trim();
  if (!hasRequiredReviewToken.value) {
    error.value = REVIEW_TOKEN_MISSING;
    return;
  }
  const expectedReviewToken = detail.value.reviewToken;
  const context = currentReviewAction(technicianId);
  if (!context) {
    error.value = SESSION_EXPIRED;
    return;
  }
  showReject.value = false;
  await act(
    () => adminOfficeVisitsApi.rejectReview(technicianId, reason, { expectedReviewToken, scope: scopeOf(context) }),
    'Đã từ chối hồ sơ và thông báo cho thợ.',
    'Chưa từ chối được hồ sơ, vui lòng thử lại.',
    context,
    { closeOnSuccess: true },
  );
};
</script>

<template>
  <div class="space-y-5">
    <!-- Header: Tiêu đề và mô tả nghiệp vụ chuẩn FixHome -->
    <div class="animate-slide-up flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex items-center gap-3.5">
        <ConsoleTitleArtwork src="/images/ui/console-profile-review.png" />
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">Duyệt hồ sơ</h1>
          <p class="mt-0.5 text-sm text-ink-600 text-pretty">
            Xác minh hồ sơ và kỹ năng đăng ký của kỹ thuật viên: đối chiếu danh tính, chọn hình thức trực tuyến hoặc gặp trực tiếp, rồi duyệt cấp độ kỹ năng.
          </p>
        </div>
      </div>
      <div class="flex items-center gap-2 self-start sm:self-auto">
        <ConsoleMoreMenu>
          <ConsoleMenuItem :disabled="loading" @click="load">Làm mới danh sách</ConsoleMenuItem>
          <ConsoleMenuItem @click="goToOfficeVisits">Lịch hẹn trụ sở</ConsoleMenuItem>
        </ConsoleMoreMenu>
      </div>
    </div>

    <!-- 4 Thẻ thống kê: đồng bộ Console -->
    <div class="animate-slide-up-delay-1 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <ConsoleStatCard
        interactive
        :active="activeCardFilter === 'ALL' && stageFilter === 'ALL' && appointmentFilter === 'ALL'"
        :loading="summaryLoading"
        label="Tổng hồ sơ"
        :value="stats.total"
        sublabel="Hồ sơ đang theo dõi"
        :icon="FileText"
        tone="brand"
        title="Nhấn để xem tất cả hồ sơ"
        @click="filterByCard('ALL')"
      />

      <ConsoleStatCard
        interactive
        :active="activeCardFilter === 'WAITING_BOOKING'"
        :loading="summaryLoading"
        label="Chờ đặt lịch"
        :value="stats.waitingBooking"
        sublabel="Chưa xếp lịch trụ sở"
        :icon="Calendar"
        tone="warning"
        title="Nhấn để lọc hồ sơ chờ đặt lịch"
        @click="filterByCard('WAITING_BOOKING')"
      >
        <template v-if="typeof stats.waitingBooking === 'string'" #default>
          <span class="font-sans text-base font-semibold tracking-normal text-ink-600" data-testid="profile-count-unavailable">{{ stats.waitingBooking }}</span>
        </template>
      </ConsoleStatCard>

      <ConsoleStatCard
        interactive
        :active="activeCardFilter === 'BOOKED'"
        :loading="summaryLoading"
        label="Đã đặt lịch"
        :value="stats.booked"
        sublabel="Có lịch hẹn trụ sở"
        :icon="Calendar"
        tone="success"
        title="Nhấn để lọc hồ sơ đã đặt lịch"
        @click="filterByCard('BOOKED')"
      >
        <template v-if="typeof stats.booked === 'string'" #default>
          <span class="font-sans text-base font-semibold tracking-normal text-ink-600" data-testid="profile-count-unavailable">{{ stats.booked }}</span>
        </template>
      </ConsoleStatCard>

      <ConsoleStatCard
        interactive
        :active="activeCardFilter === 'WAITING_SKILL'"
        :loading="summaryLoading"
        label="Chờ duyệt kỹ năng"
        :value="stats.waitingSkillApproval"
        sublabel="Hồ sơ đủ điều kiện duyệt"
        :icon="Award"
        tone="brand"
        title="Nhấn để lọc hồ sơ chờ duyệt kỹ năng"
        @click="filterByCard('WAITING_SKILL')"
      >
        <template v-if="typeof stats.waitingSkillApproval === 'string'" #default>
          <span class="font-sans text-base font-semibold tracking-normal text-ink-600" data-testid="profile-count-unavailable">{{ stats.waitingSkillApproval }}</span>
        </template>
      </ConsoleStatCard>
    </div>

    <p v-if="isListCapped" role="status" class="rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">
      <template v-if="listStage">Đang hiển thị 200 hồ sơ đầu của nhóm này. Dùng tìm kiếm để tìm đúng hồ sơ.</template>
      <template v-else>Đang hiển thị tối đa 200 hồ sơ. Chọn một nhóm hoặc dùng tìm kiếm để tìm đúng hồ sơ.</template>
    </p>

    <!-- Thanh tìm kiếm và bộ lọc: cùng 1 hàng, cân đối, bố trí hiện đại -->
    <div class="animate-slide-up-delay-2 relative z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink-100 bg-white p-3 shadow-2xs">
      <div class="flex flex-1 flex-wrap items-center gap-2.5">
        <!-- Ô tìm kiếm -->
        <div class="relative min-w-[260px] flex-1 max-w-md">
          <Search class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-400" :size="16" aria-hidden="true" />
          <input
            v-model="searchQuery"
            type="search"
            placeholder="Tìm tên, email hoặc SĐT kỹ thuật viên"
            aria-label="Tìm kiếm hồ sơ"
            class="h-10 w-full rounded-xl border border-ink-200/90 bg-white pl-9 pr-3 text-sm text-ink-900 placeholder:text-ink-400 transition-colors focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
        </div>

        <!-- Bộ lọc giai đoạn -->
        <div class="relative">
          <select
            v-model="stageFilter"
            aria-label="Bộ lọc giai đoạn"
            class="h-10 appearance-none rounded-xl border border-ink-200/90 bg-white pl-3.5 pr-8 text-xs sm:text-sm font-medium text-ink-700 transition-colors focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 cursor-pointer"
          >
            <option value="ALL">Giai đoạn: Tất cả</option>
            <option value="visit_required">Chờ thợ đặt lịch</option>
            <option value="visit_scheduled">Đã đặt lịch lên trụ sở</option>
            <option value="profile_review">Chờ duyệt hồ sơ và kỹ năng</option>
            <option value="profile_rejected">Hồ sơ bị từ chối</option>
            <option value="visit_blocked">Bị khóa đặt lịch</option>
          </select>
          <ChevronDown class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-400" :size="14" aria-hidden="true" />
        </div>

        <!-- Bộ lọc lịch hẹn -->
        <div class="relative">
          <select
            v-model="appointmentFilter"
            aria-label="Bộ lọc lịch hẹn"
            class="h-10 appearance-none rounded-xl border border-ink-200/90 bg-white pl-3.5 pr-8 text-xs sm:text-sm font-medium text-ink-700 transition-colors focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 cursor-pointer"
          >
            <option value="ALL">Lịch hẹn: Tất cả</option>
            <option value="NO_VISIT">Chưa đặt lịch</option>
            <option value="HAS_VISIT">Đã đặt lịch</option>
          </select>
          <ChevronDown class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-400" :size="14" aria-hidden="true" />
        </div>

        <!-- Nút đặt lại bộ lọc -->
        <button
          v-if="hasFilters"
          type="button"
          class="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-ink-200 bg-ink-50/80 px-3 text-xs font-medium text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900"
          @click="resetFilters"
        >
          <RotateCcw :size="14" aria-hidden="true" />
          <span>Đặt lại</span>
        </button>
      </div>

      <!-- Nút Sắp lịch sang Lịch hẹn trụ sở -->
      <button
        type="button"
        class="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-brand-600 px-4 text-xs sm:text-sm font-semibold text-white shadow-xs transition-colors hover:bg-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shrink-0"
        @click="goToOfficeVisits"
      >
        <Calendar :size="16" aria-hidden="true" />
        <span>Sắp lịch</span>
        <ChevronDown :size="14" class="opacity-80" aria-hidden="true" />
      </button>
    </div>

    <!-- Thông báo lỗi hoặc thành công -->
    <Transition name="fh-fade-slide">
      <p v-if="error" class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
        {{ error }}
      </p>
    </Transition>
    <Transition name="fh-fade-slide">
      <p v-if="successMessage && !detail" class="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
        {{ successMessage }}
      </p>
    </Transition>

    <!-- Danh sách hồ sơ -->
    <div class="animate-slide-up-delay-3 relative z-10">
      <ConsoleLoadError v-if="loadError" :message="loadError" @retry="load" />

      <div v-else class="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-2xs">
        <div class="overflow-x-auto overscroll-x-contain">
          <table class="w-full text-left text-sm">
            <thead>
              <tr class="border-b border-ink-100 bg-ink-25/50">
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-ink-600">Kỹ thuật viên</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-ink-600 hidden md:table-cell">Kỹ năng / Chuyên môn chính</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-ink-600">Giai đoạn</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-ink-600 hidden lg:table-cell">Lịch hẹn</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-ink-600">Trạng thái hồ sơ</th>
                <th scope="col" class="whitespace-nowrap px-4 py-3.5 text-right text-xs font-semibold text-ink-600">Thao tác</th>
              </tr>
            </thead>

            <tbody class="divide-y divide-ink-100">
              <!-- Loading Skeleton -->
              <template v-if="loading">
                <tr v-for="n in 5" :key="`skeleton-${n}`" class="animate-pulse">
                  <td class="px-4 py-3.5">
                    <div class="flex items-center gap-3">
                      <div class="h-10 w-10 rounded-full bg-ink-200/75 shrink-0"></div>
                      <div class="space-y-1.5">
                        <div class="h-4 w-28 rounded bg-ink-200/75"></div>
                        <div class="h-3 w-36 rounded bg-ink-200/60"></div>
                      </div>
                    </div>
                  </td>
                  <td class="px-4 py-3.5 hidden md:table-cell"><div class="h-6 w-36 rounded-lg bg-ink-200/75"></div></td>
                  <td class="px-4 py-3.5"><div class="h-4 w-24 rounded bg-ink-200/75"></div></td>
                  <td class="px-4 py-3.5 hidden lg:table-cell"><div class="h-4 w-28 rounded bg-ink-200/75"></div></td>
                  <td class="px-4 py-3.5"><div class="h-6 w-28 rounded-lg bg-ink-200/75"></div></td>
                  <td class="px-4 py-3.5 text-right"><div class="inline-block h-8 w-20 rounded-lg bg-ink-200/75"></div></td>
                </tr>
              </template>

              <!-- Empty State -->
              <tr v-else-if="filteredRows.length === 0">
                <td colspan="6" class="px-4 py-12 text-center text-sm text-ink-500">
                  <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-ink-50 text-ink-400">
                    <Search :size="22" aria-hidden="true" />
                  </div>
                  <p class="mt-2.5 font-medium text-ink-700">Không tìm thấy hồ sơ nào</p>
                  <p class="text-xs text-ink-400">Thử thay đổi bộ lọc hoặc từ khóa tìm kiếm</p>
                  <button
                    v-if="hasFilters"
                    type="button"
                    class="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-ink-50"
                    @click="resetFilters"
                  >
                    Xóa tất cả bộ lọc
                  </button>
                </td>
              </tr>

              <!-- Data Rows -->
              <tr
                v-else
                v-for="row in paginatedRows"
                :key="row.technicianId"
                class="group cursor-pointer transition-[background-color] duration-150 hover:bg-brand-50/35"
                :class="detail?.technicianId === row.technicianId ? 'border-l-4 border-l-brand-600 bg-brand-50/20' : ''"
                @click="openDetail(row.technicianId)"
              >
                <!-- Kỹ thuật viên (Avatar + Tên + Email/SĐT) -->
                <td class="px-4 py-3.5">
                  <div class="flex items-center gap-3">
                    <div class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-ink-100 bg-brand-50 text-xs font-bold text-brand-700 font-num">
                      <img
                        v-if="(row as unknown as { avatarUrl?: string }).avatarUrl"
                        :src="(row as unknown as { avatarUrl?: string }).avatarUrl"
                        :alt="row.fullName"
                        class="h-full w-full object-cover"
                      />
                      <span v-else>{{ getInitials(row.fullName) }}</span>
                    </div>

                    <div class="min-w-0">
                      <button
                        type="button"
                        class="cursor-pointer text-left font-semibold text-ink-900 transition-colors group-hover:text-brand-600 hover:text-brand-600 truncate block"
                        @click.stop="openDetail(row.technicianId)"
                      >
                        {{ row.fullName || 'Kỹ thuật viên' }}
                      </button>
                      <div class="flex items-center gap-1.5 text-xs text-ink-500 font-num truncate mt-0.5">
                        <Mail :size="12" class="shrink-0 text-ink-400" aria-hidden="true" />
                        <span class="truncate">{{ row.email || '—' }}</span>
                      </div>
                      <div v-if="row.phoneNumber" class="flex items-center gap-1.5 text-xs text-ink-400 font-num truncate mt-0.5">
                        <Phone :size="11" class="shrink-0 text-ink-400" aria-hidden="true" />
                        <span>{{ row.phoneNumber }}</span>
                      </div>
                    </div>
                  </div>
                </td>

                <!-- Kỹ năng / Chuyên môn chính -->
                <td class="px-4 py-3.5 hidden md:table-cell">
                  <div class="inline-flex items-center gap-1.5 rounded-lg border border-ink-200/80 bg-ink-50/60 px-2.5 py-1 text-xs font-medium text-ink-700">
                    <component :is="getPrimarySkill(row).icon" :size="14" class="shrink-0 text-ink-500" aria-hidden="true" />
                    <span>{{ getPrimarySkill(row).name }}</span>
                  </div>
                </td>

                <!-- Giai đoạn (Dot indicator + Text) -->
                <td class="px-4 py-3.5">
                  <div class="flex items-center gap-2 text-xs">
                    <span class="h-2 w-2 shrink-0 rounded-full" :class="getStageDotTone(row.stage)"></span>
                    <span :class="row.stage ? 'text-ink-700 font-medium' : 'text-amber-700 font-medium'">
                      {{ reviewStageDisplayLabel(row.stage, row.reviewMode) }}
                    </span>
                  </div>
                  <span v-if="row.reviewMode" class="mt-0.5 block text-[11px] text-ink-500">{{ reviewModeLabel(row.reviewMode) }}</span>
                </td>

                <!-- Lịch hẹn -->
                <td class="px-4 py-3.5 hidden lg:table-cell">
                  <template v-if="row.visit">
                    <div class="flex items-center gap-1.5 text-xs text-ink-800 font-num font-medium">
                      <Calendar :size="13" class="shrink-0 text-ink-400" aria-hidden="true" />
                      <span>{{ formatAppointmentDate(row.visit.scheduledAt) }}</span>
                    </div>
                    <div v-if="row.visit.officeName" class="text-[11px] text-ink-500 mt-0.5 truncate max-w-[180px]">
                      {{ row.visit.officeName }}
                    </div>
                    <div v-if="row.missedVisits" class="text-[11px] font-semibold text-rose-600 font-num mt-0.5">
                      Đã vắng {{ row.missedVisits }} lần
                    </div>
                  </template>
                  <span v-else class="text-xs text-ink-400">Chưa đặt lịch</span>
                </td>

                <!-- Trạng thái hồ sơ -->
                <td class="px-4 py-3.5">
                  <div
                    class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium"
                    :class="statusBadgeClasses(getProfileStatusBadge(row).tone)"
                  >
                    <component :is="getProfileStatusBadge(row).icon" :size="13" class="shrink-0" aria-hidden="true" />
                    <span>{{ getProfileStatusBadge(row).label }}</span>
                  </div>
                </td>

                <!-- Thao tác (Xem hồ sơ + Menu) -->
                <td class="px-4 py-3.5 text-right">
                  <div class="flex items-center justify-end gap-1.5" @click.stop>
                    <button
                      type="button"
                      class="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 text-xs font-semibold text-ink-700 shadow-2xs transition-all hover:border-brand-300 hover:bg-ink-50 hover:text-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
                      :disabled="loadingProfileId === row.technicianId"
                      @click.stop="openDetail(row.technicianId)"
                    >
                      <Loader2 v-if="loadingProfileId === row.technicianId" :size="13" class="animate-spin text-brand-600" aria-hidden="true" />
                      <span>Xem hồ sơ</span>
                    </button>

                    <ConsoleMoreMenu>
                      <ConsoleMenuItem @click="openDetail(row.technicianId)">Xem chi tiết hồ sơ</ConsoleMenuItem>
                      <ConsoleMenuItem @click="goToOfficeVisits">Xem lịch hẹn trụ sở</ConsoleMenuItem>
                      <ConsoleMenuItem v-if="row.email" @click="copyToClipboard(row.email, 'email')">Sao chép email</ConsoleMenuItem>
                      <ConsoleMenuItem v-if="row.phoneNumber" @click="copyToClipboard(row.phoneNumber, 'số điện thoại')">Sao chép SĐT</ConsoleMenuItem>
                    </ConsoleMoreMenu>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Pagination Footer -->
        <div v-if="filteredRows.length > 0" class="flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 bg-white px-4 py-3.5 text-xs text-ink-600">
          <div class="font-num">
            Hiển thị <span class="font-semibold text-ink-900">{{ (page - 1) * pageSize + 1 }} - {{ serverPage ? (page - 1) * pageSize + filteredRows.length : Math.min(page * pageSize, filteredRows.length) }}</span> trên <span class="font-semibold text-ink-900">{{ listTotalText }}</span> hồ sơ
          </div>

          <ConsolePagination v-if="totalPages > 1" v-model:page="page" :total-pages="totalPages" :disabled="loading" />
        </div>
      </div>
    </div>

    <!-- Drawer Chi tiết hồ sơ (Giữ nguyên toàn bộ logic nghiệp vụ) -->
    <Teleport to="body">
      <Transition name="fh-drawer">
        <div
          v-if="detail"
          ref="profileReviewDialog"
          class="fixed inset-0 z-50 flex justify-end bg-ink-950/45"
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-review-title"
          @click.self="closeDetail"
          @keydown="onProfileReviewKeydown"
        >
          <section class="fh-drawer-panel relative flex h-full w-full max-w-2xl flex-col overflow-hidden border-l border-ink-200 bg-white shadow-(--shadow-e3)">
            <header class="flex shrink-0 items-start justify-between gap-3 border-b border-ink-200 bg-ink-25/60 px-6 py-4">
              <div class="min-w-0">
                <h3 id="profile-review-title" class="text-base font-semibold text-ink-900">Xác minh hồ sơ: {{ detail.technician.fullName }}</h3>
                <p class="truncate font-num text-sm text-ink-500">{{ detail.technician.phoneNumber || detail.technician.email }}</p>
              </div>
              <div class="flex shrink-0 items-center gap-2">
                <FhStatusPill :status="stageTone(detail.stage)" :label="reviewStageDisplayLabel(detail.stage, detail.reviewMode)" />
                <button
                  type="button"
                  class="cursor-pointer rounded-[var(--radius-sm)] p-1.5 text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  aria-label="Đóng"
                  @click="closeDetail"
                >
                  <X :size="18" aria-hidden="true" />
                </button>
              </div>
            </header>

            <div class="flex-1 space-y-5 overflow-y-auto overscroll-contain px-6 py-5">
              <Transition name="fh-fade-slide">
                <p v-if="error" role="alert" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-800">{{ error }}</p>
              </Transition>
              <Transition name="fh-fade-slide">
                <p v-if="successMessage" role="status" class="rounded-[var(--radius-sm)] border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{{ successMessage }}</p>
              </Transition>
              <section class="space-y-1.5 rounded-[var(--radius-md)] border border-ink-200 bg-white p-4 text-sm text-ink-700">
                <h4 class="text-sm font-semibold text-ink-900">Thông tin định danh</h4>
                <p>Họ tên: <span class="font-medium text-ink-900">{{ detail.technician.fullName || 'Chưa có dữ liệu' }}</span></p>
                <p>Email: {{ detail.technician.email || 'Chưa có dữ liệu' }}</p>
                <p>Số điện thoại: {{ detail.technician.phoneNumber || 'Chưa có dữ liệu' }}</p>
                <p>CCCD: <span data-testid="masked-citizen-id" class="font-num">{{ maskedCitizenId }}</span></p>
                <p>Kết quả xác minh danh tính: <span class="font-medium text-ink-900">{{ identityStatusLabel }}</span></p>
              </section>

              <p
                v-if="detail.experienceExceedsAge"
                role="status"
                class="flex items-start gap-2 rounded-[var(--radius-md)] border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800"
              >
                <AlertTriangle :size="16" class="mt-0.5 shrink-0" aria-hidden="true" />
                <span>Kinh nghiệm khai báo ({{ detail.profile.yearsExperience }} năm) nhiều hơn tuổi hiện tại của thợ. Vui lòng kiểm tra lại thông tin trước khi duyệt.</span>
              </p>

              <section v-if="hasReviewModeField" class="space-y-2 rounded-[var(--radius-md)] border border-ink-200 bg-white p-4">
                <h4 class="text-sm font-semibold text-ink-900">Hình thức xác minh</h4>
                <p class="text-sm text-ink-700">
                  Hình thức hiện tại:
                  <span class="font-medium text-ink-900">{{ reviewModeLabel(detail.reviewMode) }}</span>
                </p>
                <p v-if="openScheduledVisit && detail.reviewMode !== 'online'" class="text-xs text-warning-700">
                  {{ openScheduledVisit.isCurrentAttempt === false ? 'Còn lịch hẹn trụ sở của lượt xét duyệt trước chưa xử lý.' : 'Hồ sơ đang có lịch hẹn trụ sở.' }}
                  Cần xử lý lịch hẹn trước khi chuyển sang xác minh trực tuyến.
                </p>
                <p v-if="canDecide && modeCapableStage && detail.reviewMode === null && !canStartOnlineReview" class="text-xs text-ink-500">
                  {{ ONLINE_REVIEW_UNAVAILABLE }}
                </p>
                <div v-if="canChooseMode" class="flex flex-wrap gap-2 pt-1">
                  <FhButton
                    v-if="detail.reviewMode !== 'online' && canStartOnlineReview"
                    variant="secondary"
                    size="sm"
                    :disabled="busy || !!openScheduledVisit"
                    :title="openScheduledVisit ? 'Cần xử lý lịch hẹn trụ sở trước' : undefined"
                    @click="chooseOnlineMode"
                  >
                    Xác minh trực tuyến
                  </FhButton>
                  <FhButton
                    v-if="detail.reviewMode !== 'in_person'"
                    variant="secondary"
                    size="sm"
                    :disabled="busy"
                    @click="openModeReason"
                  >
                    Yêu cầu gặp trực tiếp
                  </FhButton>
                </div>
                <p v-else-if="canDecide && modeCapableStage && !detail.reviewToken" class="text-xs text-ink-500">
                  Hồ sơ chưa có mã xét duyệt hiện hành. Tải lại hồ sơ để tiếp tục.
                </p>
              </section>

              <section v-if="missingRequirements" class="space-y-1.5 rounded-[var(--radius-md)] border border-ink-200 bg-white p-4 text-sm text-ink-700">
                <h4 class="text-sm font-semibold text-ink-900">Thông tin còn thiếu</h4>
                <p v-if="missingRequirements.length === 0" class="text-sm text-success-700">Đã ghi nhận đủ thông tin bắt buộc.</p>
                <ul v-else class="list-disc space-y-1 pl-5 text-sm text-warning-800">
                  <li v-for="code in missingRequirements" :key="code">{{ missingRequirementLabel(code) }}</li>
                </ul>
              </section>

              <section class="space-y-2 rounded-[var(--radius-md)] border border-ink-200 bg-ink-25/50 p-4">
                <h4 class="text-sm font-semibold text-ink-900">Buổi gặp tại trụ sở</h4>
                <p v-if="scheduledVisit" class="text-sm text-ink-700">
                  {{ scheduledVisit.officeName }}, <span class="font-num">{{ formatTime(scheduledVisit.scheduledAt) }}</span>
                </p>
                <p v-else-if="attendedVisit" class="text-sm font-medium text-success-700">Đã có mặt tại trụ sở ({{ attendedVisit.officeName }}, <span class="font-num">{{ formatTime(attendedVisit.scheduledAt) }}</span>).</p>
                <p v-else-if="detail.reviewMode === 'online'" class="text-sm text-ink-500">Hình thức xác minh trực tuyến không cần lịch hẹn tại trụ sở.</p>
                <p v-else class="text-sm text-ink-500">Thợ chưa đặt lịch.</p>
                <p v-if="detail.reviewMode === 'online' && (scheduledVisit || attendedVisit)" class="text-xs text-ink-500">Hình thức xác minh trực tuyến không cần lịch hẹn tại trụ sở.</p>
                <p v-else-if="detail.reviewMode !== 'online' && !attendedVisit" class="text-xs text-ink-500">Quản lý dịch vụ ghi nhận buổi gặp (có mặt, vắng, cho đặt lại) ở mục "Lịch hẹn trụ sở".</p>
              </section>

              <section class="space-y-2 rounded-[var(--radius-md)] border border-ink-200 bg-white p-4">
                <h4 class="text-sm font-semibold text-ink-900">Lịch sử hẹn tại trụ sở</h4>
                <p v-if="visitHistory.length === 0" class="text-sm text-ink-500">Chưa có lịch sử hẹn tại trụ sở.</p>
                <ul v-else class="divide-y divide-ink-100">
                  <li v-for="visit in visitHistory" :key="visit.id" class="space-y-1 py-2 first:pt-0 last:pb-0">
                    <p class="text-sm font-medium text-ink-800">{{ visitStatusLabel(visit.status) }} · {{ visit.officeName }}</p>
                    <p v-if="visit.isCurrentAttempt === false" class="text-xs text-ink-500">Thuộc lượt xét duyệt trước</p>
                    <p class="font-num text-xs text-ink-600">{{ formatTime(visit.scheduledAt) }}</p>
                    <p v-if="visit.note" class="text-xs text-ink-600">{{ visit.note }}</p>
                  </li>
                </ul>
              </section>

              <section class="space-y-2">
                <h4 class="text-sm font-semibold text-ink-900">Kỹ năng và cấp độ</h4>
                <p class="text-xs text-ink-500">Tài liệu liên quan hiển thị trong danh sách hồ sơ bên dưới. Chọn cấp độ và xác nhận cho cả nhóm; bỏ chọn "Xác nhận" nếu chưa đủ căn cứ.</p>
                <ProfileSkillGroups
                  :skills="activeSkills"
                  :evidence="[]"
                  :decisions="decisions"
                  :readonly="!canDecide"
                  :show-reason-errors="showReasonErrors"
                  @change="changeDecisions"
                />
                <p v-if="inactiveSkills.length > 0" class="text-xs text-ink-500">
                  Kỹ năng không còn trong đợt đăng ký hiện tại: {{ inactiveSkills.map((skill) => skill.serviceName).join(', ') }}.
                </p>
              </section>

              <StaffSupplementalEvidencePanel
                :verification-id="detail.verificationId"
                :verification-status="verificationRecord?.status ?? null"
                :can-upload="canUploadSupplementalEvidence"
                :existing-documents="verificationRecord?.documents ?? detail.documents"
                :skill-evidence="detail.evidence"
                :skills="detail.skills"
              />
              <section class="space-y-1.5 rounded-[var(--radius-md)] border border-ink-200 bg-white p-4 text-sm text-ink-700">
                <h4 class="text-sm font-semibold text-ink-900">Đối chiếu danh tính</h4>
                <p v-if="detail.faceMatchScore != null" class="text-xs text-ink-600">
                  Độ khớp ảnh CCCD và chân dung tham khảo: <strong class="font-num text-ink-900">{{ detail.faceMatchScore }}%</strong>.
                </p>
                <p v-else class="text-xs text-ink-500">Chưa có kết quả so khớp khuôn mặt.</p>
              </section>
              <section class="space-y-1.5 rounded-[var(--radius-md)] border border-ink-200 bg-ink-25/50 p-4 text-sm text-ink-700">
                <h4 class="text-sm font-semibold text-ink-900">Hồ sơ nghề</h4>
                <p>Kinh nghiệm: <span class="font-num font-medium text-ink-900">{{ detail.profile.yearsExperience }}</span> năm. Bán kính phục vụ: <span class="font-num font-medium text-ink-900">{{ detail.profile.serviceRadiusKm }}</span> km.</p>
                <p>Địa chỉ: {{ detail.profile.fullAddress || 'Chưa cập nhật' }}</p>
                <p class="text-pretty">Giới thiệu: {{ detail.profile.bio || 'Chưa cập nhật' }}</p>
                <p v-if="detail.profile.rejectionReason" class="text-danger-700">Lý do từ chối trước đó: {{ detail.profile.rejectionReason }}</p>
              </section>

              <section class="space-y-1.5 rounded-[var(--radius-md)] border border-ink-200 bg-white p-4 text-sm text-ink-700">
                <h4 class="text-sm font-semibold text-ink-900">Thông tin xét duyệt đã lưu</h4>
                <p>Trạng thái hiện tại: {{ reviewStageDisplayLabel(detail.stage, detail.reviewMode) }}</p>
                <p v-if="detail.profile.rejectionReason" class="text-danger-700">Lý do từ chối đã lưu: {{ detail.profile.rejectionReason }}</p>
                <p v-else class="text-ink-500">Chưa có dữ liệu lịch sử xét duyệt.</p>
              </section>
            </div>

            <footer class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-ink-200 bg-ink-25/60 px-6 py-4">
              <p v-if="detail.stage !== 'profile_review'" class="text-xs text-ink-500">
                {{ detail.reviewMode === 'in_person' ? 'Cần ghi nhận buổi gặp tại trụ sở trước khi duyệt hồ sơ.' : 'Chỉ duyệt hồ sơ khi thông tin và kỹ năng đăng ký đã đủ căn cứ.' }}
              </p>
              <p v-else-if="blockingRequirements.length > 0" class="text-xs text-warning-700">Còn thông tin bắt buộc chưa đầy đủ, chưa thể duyệt hồ sơ.</p>
              <span v-else />
              <div class="flex flex-wrap justify-end gap-2">
                <FhButton variant="secondary" size="sm" @click="closeDetail">Đóng</FhButton>
                <FhButton v-if="canDecide && detail.stage === 'profile_rejected'" variant="secondary" size="sm" :disabled="busy" @click="reopen">Mở lại hồ sơ</FhButton>
                <FhButton v-if="canDecide && detail.stage !== 'profile_rejected' && detail.stage !== 'approved'" variant="secondary" size="sm" :disabled="busy" @click="openReject">Từ chối</FhButton>
                <FhButton v-if="canDecide && canApprove" variant="primary" size="sm" :loading="busy" :disabled="busy" @click="approve">Duyệt hồ sơ</FhButton>
              </div>
            </footer>
          </section>
        </div>
      </Transition>
    </Teleport>

    <!-- Dialog từ chối hồ sơ -->
    <FhConfirmDialog
      :open="showReject && draftsCurrent"
      :loading="busy"
      title="Từ chối hồ sơ"
      consequence="Thợ sẽ nhận thông báo kèm lý do và có thể chỉnh sửa rồi gửi lại."
      confirm-text="Từ chối"
      cancel-text="Quay lại"
      @confirm="confirmReject"
      @cancel="cancelReject"
    >
      <label class="block text-sm font-medium text-ink-700" for="profile-reject-reason">Lý do từ chối</label>
      <textarea id="profile-reject-reason" v-model="rejectReason" maxlength="2000" rows="3" class="mt-1.5" :class="consoleTextarea" placeholder="Ví dụ: bản công chứng bằng cấp không rõ"></textarea>
      <Transition name="fh-fade-slide">
        <p v-if="rejectError" class="mt-1 text-sm text-danger-600" role="alert">{{ rejectError }}</p>
      </Transition>
    </FhConfirmDialog>

    <!-- Dialog chọn hình thức gặp trực tiếp: lý do chỉ dùng nội bộ -->
    <FhConfirmDialog
      :open="showModeReason && draftsCurrent"
      :loading="busy"
      :danger="false"
      title="Yêu cầu gặp trực tiếp"
      consequence="Lý do chỉ dùng nội bộ để đối chiếu; thợ sẽ nhận hướng dẫn bước tiếp theo, không thấy nội dung này."
      confirm-text="Lưu hình thức"
      cancel-text="Quay lại"
      @confirm="confirmInPersonMode"
      @cancel="cancelModeReason"
    >
      <label class="block text-sm font-medium text-ink-700" for="profile-mode-reason">Lý do cần gặp trực tiếp</label>
      <textarea id="profile-mode-reason" v-model="modeReason" maxlength="500" rows="3" class="mt-1.5" :class="consoleTextarea" placeholder="Ví dụ: cần đối chiếu giấy tờ gốc tại trụ sở"></textarea>
      <p class="mt-1 text-xs text-ink-500">Từ 5 đến 500 ký tự. Nội dung này không gửi cho thợ.</p>
      <Transition name="fh-fade-slide">
        <p v-if="modeReasonError" class="mt-1 text-sm text-danger-600" role="alert">{{ modeReasonError }}</p>
      </Transition>
    </FhConfirmDialog>
  </div>
</template>
