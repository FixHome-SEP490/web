<script setup lang="ts">
import { toBankAccountName } from '../../../utils/formatters';
import { computed, onMounted, ref } from 'vue';
import { Pencil, X } from 'lucide-vue-next';
import { FhButton } from '../../../components';
import ConsolePageHeader from '../../../components/console/ConsolePageHeader.vue';
import ConsoleLoadError from '../../../components/console/ConsoleLoadError.vue';
import ConsoleMoreMenu from '../../../components/console/ConsoleMoreMenu.vue';
import ConsoleMenuItem from '../../../components/console/ConsoleMenuItem.vue';
import ConsoleSearch from '../../../components/console/ConsoleSearch.vue';
import ConsoleTable, { type ConsoleColumn } from '../../../components/console/ConsoleTable.vue';
import { CONSOLE_LOAD_ERROR, consoleField, consoleLabel } from '../../../components/console/console-ui';
import { useDialogFocus } from '../../../composables/useDialogFocus';
import {
  adminConfigApi,
  type AdminConfigItem,
  type ConfigEffectStatus,
  type ConfigValueType,
} from '../../../api/admin-config.api';
import { userFacingError } from '../../../utils/user-facing-error';

interface ConfigDefinition {
  key: string;
  description: string;
  valueType: ConfigValueType;
  effectStatus: ConfigEffectStatus;
  consumerEvidence?: string | null;
  min?: number;
  max?: number;
  maxLength?: number;
  enumValues?: string[];
  /** One short line shown under the setting and in its edit box. */
  help?: string;
}

// Ranges the server enforces (admin-config.service KEY_VALIDATION) for settings this page
// lists without a definition of its own, so a bad value is caught here in Vietnamese.
// Settings whose stored description is still in English: show the Vietnamese wording instead.
// PO 25/12/2026: every setting reads in plain words, so the server wording is replaced here too.
const REMOTE_DESCRIPTIONS: Record<string, string> = {
  'warranty.customer_slot_expire_days': 'Số ngày khách được chọn lại buổi bảo hành; quá hạn thì yêu cầu tự đóng',
  'auth.require_phone_verified': 'Bắt buộc xác thực số điện thoại trước khi khách đặt lịch và thợ nhận việc (1 = bật, 0 = tắt)',
  'invitation_contact.enabled': 'Thợ được mời xem số điện thoại và nhắn tin cho khách trước khi nhận việc',
  'booking_guarantee.enabled': 'Khoản đảm bảo khi đặt lịch – Bật/Tắt (tắt chỉ chặn khoản mới, khoản đang giữ vẫn xử lý đến hết)',
  'booking_guarantee.amount_vnd': 'Số tiền đảm bảo mỗi lượt đặt (đổi mức không ảnh hưởng khoản đang giữ)',
  'booking_guarantee.cohort': 'Khách nào được mời chọn khoản đảm bảo',
  'booking_guarantee.technician_share_bps': 'Phần của thợ khi khoản đảm bảo bị giữ hợp lệ, tính theo phần vạn (9000 = 90%)',
  'wallet.minimum_balance': 'Số dư ví tối thiểu để thợ được nhận việc',
  'parts.receipt_required_from_vnd': 'Linh kiện thợ mua hộ có giá từ mức này phải chụp hoá đơn và ghi số tiền trên hoá đơn',
  'parts.markup_flag_pct': 'Giá thợ khai cao hơn hoá đơn quá bấy nhiêu % thì báo quản lý dịch vụ kiểm tra',
  'parts.reference_ratio_flag': 'Tiền linh kiện cao hơn tiền công quá bấy nhiêu lần thì báo quản lý dịch vụ kiểm tra',
  'parts.customer_paid_mismatch_pct': 'Số tiền linh kiện khách báo đã trả lệch với thợ khai quá bấy nhiêu % thì báo quản lý dịch vụ',
  'warranty.tech_remind_hours': 'Yêu cầu bảo hành đã giao mà thợ chưa nhận sau bấy nhiêu giờ thì nhắc thợ một lần',
  'warranty.tech_response_hours': 'Thời gian thợ phải nhận hoặc từ chối yêu cầu bảo hành; quá hạn thì báo quản lý giao lại',
  'warranty.inspection_hours': 'Thời gian thợ phải đến kiểm tra kể từ khi nhận yêu cầu bảo hành; quá hạn thì báo quản lý',
  'warranty.unavailable_review_hours': 'Thời gian quản lý phải xem lý do thợ không đến được hoặc không phản hồi; quá hạn thì nhắc quản lý',
  'warranty.customer_response_hours': 'Thời gian khách phản hồi kết luận hoặc xác nhận bảo hành đã xong; quá hạn thì tự đóng yêu cầu',
  'warranty.decline_ban_days': 'Số ngày thợ bị cấm nhận đơn mới khi từ chối bảo hành không chính đáng (0 = không cấm)',
  'warranty.replacement_labor_cap': 'Tiền công tối đa trả cho thợ khác nhận bảo hành thay; cũng là số tiền tạm thu từ thợ cũ',
  'warranty.replacement_visit_fee': 'Phí đi lại trả cho thợ khác khi kết luận không thuộc bảo hành (khách không phải trả)',
  'reputation.warranty_violation_points': 'Số điểm uy tín bị trừ khi thợ từ chối bảo hành không chính đáng, không đến hoặc không sửa',
  'office.support_phone': 'Số điện thoại thợ gọi cho quản lý khi bị khoá đặt lịch lên trụ sở (để trống thì không hiện)',
  'office.max_missed_visits': 'Thợ vắng buổi hẹn lên trụ sở bấy nhiêu lần thì bị khoá đặt lịch',
  'office.visit_days_ahead': 'Thợ được đặt lịch lên trụ sở trong bấy nhiêu ngày tới',
  'additional_cost.approval_ttl_minutes': 'Thời gian khách được duyệt chi phí phát sinh thợ báo thêm. Quá thời gian này khách không duyệt được nữa',
  'office.min_notice_hours': 'Lịch lên trụ sở phải đặt trước giờ hẹn ít nhất bấy nhiêu giờ',
  'technician.cooperation_reserve_sandbox': 'Ghi khoản bảo đảm vào sổ thử bằng tiền giả (không đụng ví thật; không dùng khi đang giữ tiền thật)',
};

// Choices for on/off and pick-one settings this page lists without a definition of its own.
const REMOTE_CHOICES: Record<string, string[]> = {
  'invitation_contact.enabled': ['true', 'false'],
  'booking_guarantee.enabled': ['true', 'false'],
  'booking_guarantee.cohort': ['high_risk', 'all'],
  'technician.cooperation_reserve_sandbox': ['off', 'on'],
};

const SERVER_LIMITS: Record<string, { min?: number; max?: number; maxLength?: number }> = {
  'wallet.minimum_balance': { min: 0, max: 100_000_000 },
  'booking_guarantee.amount_vnd': { min: 10_000, max: 1_000_000 },
  'booking_guarantee.technician_share_bps': { min: 0, max: 10_000 },
  'parts.receipt_required_from_vnd': { min: 0, max: 100_000_000 },
  'parts.markup_flag_pct': { min: 0, max: 1000 },
  'parts.reference_ratio_flag': { min: 1, max: 100 },
  'parts.customer_paid_mismatch_pct': { min: 0, max: 1000 },
  'warranty.tech_remind_hours': { min: 1, max: 720 },
  'warranty.unavailable_review_hours': { min: 1, max: 720 },
  'warranty.replacement_labor_cap': { min: 0, max: 100_000_000 },
  'warranty.replacement_visit_fee': { min: 0, max: 100_000_000 },
  'auth.require_phone_verified': { min: 0, max: 1 },
  'warranty.tech_response_hours': { min: 1, max: 720 },
  'warranty.inspection_hours': { min: 1, max: 720 },
  'warranty.customer_response_hours': { min: 1, max: 720 },
  'warranty.customer_slot_expire_days': { min: 1, max: 60 },
  'warranty.decline_ban_days': { min: 0, max: 90 },
  'reputation.warranty_violation_points': { min: 1, max: 100 },
  'office.support_phone': { maxLength: 32 },
  'office.max_missed_visits': { min: 1, max: 5 },
  'office.visit_days_ahead': { min: 1, max: 30 },
  'office.min_notice_hours': { min: 0, max: 72 },
  'inspection_fee.amount_vnd': { min: 5000, max: 1_000_000 },
  'wallet.technician_cooperation_security_reserve_vnd': { min: 0, max: 100_000_000 },
};

const INSPECTION_FEE_HELP = 'Chỉ áp dụng cho lượt đặt mới; lượt đã đặt giữ mức đã đồng ý.';

interface ConfigRow extends ConfigDefinition {
  value: string | null;
  updatedAt: string;
  available: boolean;
}

// FH-13 (PO 25/12/2026): "Hợp tác kỹ thuật viên". Holding real money is a normal on/off setting; a server that does not
// apply it yet (NOT_IMPLEMENTED) shows no row for it. The amount is its own, never the customer's booking guarantee.
const COOPERATION_KEYS = ['technician.cooperation_exit_enabled', 'wallet.technician_cooperation_security_reserve_vnd', 'technician.cooperation_reserve_live'];
const configDefinitions: ConfigDefinition[] = [
  { key: 'technician.cooperation_exit_enabled', valueType: 'enum', effectStatus: 'ACTIVE', enumValues: ['off', 'on'],
    description: 'Cho phép tạo lần dừng mới', help: 'Tắt không đảo lần dừng đã có và không dừng việc xem biên nhận, xin quay lại.' },
  { key: 'wallet.technician_cooperation_security_reserve_vnd', valueType: 'bigint', effectStatus: 'ACTIVE',
    ...SERVER_LIMITS['wallet.technician_cooperation_security_reserve_vnd'],
    description: 'Số tiền giữ khi kỹ thuật viên dừng hợp tác', help: 'Chỉ giữ khi mục "Giữ tiền thật" đang Bật. Để 0 thì không giữ. Khác với số dư tối thiểu để nhận việc và khoản đảm bảo đặt lịch của khách. Đổi mức không ảnh hưởng khoản đang giữ.' },
  { key: 'technician.cooperation_reserve_live', valueType: 'enum', effectStatus: 'ACTIVE', enumValues: ['off', 'on'],
    description: 'Giữ tiền thật khi kỹ thuật viên dừng hợp tác', help: 'Bật: kỹ thuật viên chưa rút được số tiền ở mục trên cho tới khi xong hết đơn và bảo hành cũ, rồi tự được trả lại. Mỗi người chỉ bị giữ một khoản. Tắt chỉ dừng khoản mới, khoản đang giữ vẫn xử lý đến hết.' },
  { key: 'matching.max_shortlist', valueType: 'int', effectStatus: 'NOT_IMPLEMENTED', min: 1, max: 2, description: 'Số kỹ thuật viên khách được chọn (cố định 1 đến 2, chỉ để tham khảo).' },
  { key: 'matching.mode', valueType: 'enum', effectStatus: 'STALE_REVIEW', enumValues: ['SEQUENTIAL'], description: 'Cách mời kỹ thuật viên.' },
  { key: 'matching.invitation_ttl_minutes', valueType: 'int', effectStatus: 'ACTIVE', min: 5, max: 1440, description: 'Thời gian thợ được mời có để nhận việc (phút).' },
  { key: 'geofence.radius_meters', valueType: 'int', effectStatus: 'TO_WIRE', min: 10, max: 10000, description: 'Bán kính xác nhận đã đến nơi (mét).' },
  { key: 'geofence.min_gps_accuracy_meters', valueType: 'int', effectStatus: 'ACTIVE', min: 5, max: 10000, description: 'Sai số GPS tối đa khi xác nhận đến nơi (mét).' },
  { key: 'evidence.before.min_count', valueType: 'int', effectStatus: 'ACTIVE', min: 0, max: 10, description: 'Số ảnh tối thiểu thợ chụp trước khi sửa.' },
  { key: 'evidence.after.min_count', valueType: 'int', effectStatus: 'ACTIVE', min: 0, max: 10, description: 'Số ảnh tối thiểu thợ chụp sau khi sửa xong.' },
  { key: 'evidence.max_file_mb', valueType: 'int', effectStatus: 'ACTIVE', min: 1, max: 10, description: 'Dung lượng tối đa mỗi ảnh tải lên (MB).' },
  { key: 'strike.window.days', valueType: 'int', effectStatus: 'STALE_REVIEW', min: 1, max: 365, description: 'Số ngày một lần vi phạm còn được tính.' },
  { key: 'strike.customer.threshold', valueType: 'int', effectStatus: 'STALE_REVIEW', min: 1, max: 20, description: 'Số lần vi phạm của khách trước khi bị tạm khoá.' },
  { key: 'strike.technician.threshold', valueType: 'int', effectStatus: 'STALE_REVIEW', min: 1, max: 20, description: 'Số lần vi phạm của kỹ thuật viên trước khi bị tạm khoá.' },
  { key: 'customer.suspension.hours', valueType: 'int', effectStatus: 'STALE_REVIEW', min: 1, max: 8760, description: 'Thời gian tạm khoá khách (giờ).' },
  { key: 'technician.suspension.hours', valueType: 'int', effectStatus: 'STALE_REVIEW', min: 1, max: 8760, description: 'Thời gian tạm khoá kỹ thuật viên (giờ).' },
  { key: 'cancel.grace_minutes_after_accept', valueType: 'int', effectStatus: 'STALE_REVIEW', min: 0, max: 120, description: 'Số phút sau khi thợ nhận đơn mà huỷ vẫn không bị tính vi phạm.' },
  // From 08/10/2026 discipline runs on reputation points: these two are the settings in force (the strike keys above are not read).
  { key: 'reputation.violation_points', valueType: 'int', effectStatus: 'ACTIVE', min: 1, max: 100, description: 'Số điểm uy tín bị trừ mỗi lần huỷ đơn đã có người nhận (khách hoặc thợ).' },
  { key: 'reputation.reset_months', valueType: 'int', effectStatus: 'ACTIVE', min: 1, max: 24, description: 'Điểm uy tín về lại 100 sau bấy nhiêu tháng (tài khoản đã khoá giữ nguyên).' },
  { key: 'reputation.penalty_1_below_points', valueType: 'int', effectStatus: 'ACTIVE', min: 3, max: 100, description: 'Mức phạt 1: điểm uy tín dưới mức này thì tạm khoá đặt lịch (khách) hoặc nhận việc (thợ).' },
  { key: 'reputation.penalty_1_hours', valueType: 'int', effectStatus: 'ACTIVE', min: 1, max: 8760, description: 'Mức phạt 1: số giờ tạm khoá.' },
  { key: 'reputation.penalty_2_below_points', valueType: 'int', effectStatus: 'ACTIVE', min: 2, max: 99, description: 'Mức phạt 2: điểm uy tín dưới mức này thì tạm khoá lâu hơn (phải nhỏ hơn mức 1).' },
  { key: 'reputation.penalty_2_hours', valueType: 'int', effectStatus: 'ACTIVE', min: 1, max: 8760, description: 'Mức phạt 2: số giờ tạm khoá (không ít hơn mức 1).' },
  { key: 'reputation.penalty_3_at_most_points', valueType: 'int', effectStatus: 'ACTIVE', min: 1, max: 98, description: 'Mức phạt 3: điểm uy tín từ mức này trở xuống thì tạm khoá dài nhất (phải nhỏ hơn mức 2). Hết điểm thì khoá tài khoản.' },
  { key: 'reputation.penalty_3_hours', valueType: 'int', effectStatus: 'ACTIVE', min: 1, max: 8760, description: 'Mức phạt 3: số giờ tạm khoá (không ít hơn mức 2).' },
  { key: 'order.departure_grace_minutes', valueType: 'int', effectStatus: 'ACTIVE', min: 0, max: 240, description: 'Số phút sau giờ hẹn mà kỹ thuật viên chưa xuất phát thì gửi cảnh báo.' },
  { key: 'order.departure_cancel_minutes', valueType: 'int', effectStatus: 'ACTIVE', min: 1, max: 240, description: 'Số phút sau cảnh báo mà kỹ thuật viên vẫn chưa xuất phát thì tự huỷ đơn.' },
  { key: 'compensation.arrival.amount', valueType: 'bigint', effectStatus: 'STALE_REVIEW', min: 0, max: 0, description: 'Tiền bù khi thợ đã đến nơi (không còn dùng).' },
  { key: 'commission.base', valueType: 'enum', effectStatus: 'STALE_REVIEW', enumValues: ['LABOR'], description: 'Hoa hồng tính trên phần nào của đơn (chỉ tiền công).' },
  { key: 'commission.rate_bps', valueType: 'int', effectStatus: 'ACTIVE', min: 0, max: 5000, description: 'Hoa hồng sàn thu trên tiền công.', help: 'Tính theo phần vạn: 1000 = 10%. Chỉ áp cho hoá đơn tạo sau khi đổi.' },
  { key: 'parts.warranty_ops_fee_bps', valueType: 'int', effectStatus: 'ACTIVE', min: 0, max: 500, description: 'Phí sàn thu trên tiền linh kiện thợ tự mua cho khách.', help: 'Trừ vào tiền thợ nhận. Tính theo phần vạn: 150 = 1,5%, tối đa 500 = 5%.' },
  { key: 'additional_cost.approval_ttl_minutes', valueType: 'int', effectStatus: 'ACTIVE', min: 5, max: 1440, description: 'Thời gian khách được duyệt chi phí phát sinh thợ báo thêm. Quá thời gian này khách không duyệt được nữa.' },
  { key: 'warranty.default_days', valueType: 'int', effectStatus: 'TO_WIRE', min: 0, max: 3650, description: 'Thời hạn bảo hành tiền công mặc định (ngày).' },
  { key: 'warranty.max_days', valueType: 'int', effectStatus: 'TO_WIRE', min: 0, max: 3650, description: 'Thời hạn bảo hành tối đa (ngày).' },
  { key: 'ai.provider', valueType: 'enum', effectStatus: 'STALE_REVIEW', enumValues: ['stub', 'gemini', 'openai', 'fixhome'], description: 'Nguồn chẩn đoán AI đang dùng.' },
  { key: 'ai.timeout_ms', valueType: 'int', effectStatus: 'ACTIVE', min: 5000, max: 60000, description: 'Thời gian chờ AI trả lời tối đa (mili giây, 30000 = 30 giây).', help: 'Quá thời gian này khách vẫn đặt lịch bình thường, chỉ không có gợi ý của AI.' },
  { key: 'ai.rate_limit_per_user_per_hour', valueType: 'int', effectStatus: 'ACTIVE', min: 10, max: 1000, description: 'Số lần hỏi AI tối đa của mỗi người trong một giờ.' },
  { key: 'payment.mode', valueType: 'enum', effectStatus: 'ACTIVE', enumValues: ['DEMO', 'LIVE'], description: 'Chế độ thanh toán.', help: 'Thật: thu tiền qua cổng thanh toán. Thử nghiệm: đánh dấu đã trả bằng tay, chỉ dùng khi chạy thử.' },
  { key: 'inspection_fee.enabled', valueType: 'boolean', effectStatus: 'ACTIVE', enumValues: ['true', 'false'], description: 'Phí kiểm tra – Bật/Tắt', help: INSPECTION_FEE_HELP },
  { key: 'inspection_fee.amount_vnd', valueType: 'int', effectStatus: 'ACTIVE', ...SERVER_LIMITS['inspection_fee.amount_vnd'], description: 'Phí kiểm tra (VNĐ/lượt)', help: INSPECTION_FEE_HELP },
];

const columns: ConsoleColumn[] = [
  { key: 'description', label: 'Tham số' },
  { key: 'value', label: 'Giá trị', align: 'right' },
  { key: 'actions', label: '', align: 'right' },
];

const STATUS_LABELS: Record<ConfigEffectStatus, string> = {
  ACTIVE: 'Đang áp dụng',
  TO_WIRE: 'Chưa nối vào hệ thống',
  NOT_IMPLEMENTED: 'Chưa dùng',
  STALE_REVIEW: 'Cần xem lại',
};
// Words for the enum values a parameter can take.
const VALUE_LABELS: Record<string, string> = {
  SEQUENTIAL: 'Mời lần lượt',
  SIMULTANEOUS: 'Mời cùng lúc',
  LABOR: 'Tiền công',
  stub: 'Không gọi AI',
  fixhome: 'AI của FixHome',
  DEMO: 'Thử nghiệm',
  LIVE: 'Thật',
  true: 'Bật',
  false: 'Tắt',
  on: 'Bật',
  off: 'Tắt',
  high_risk: 'Khách rủi ro cao',
  all: 'Mọi khách',
};
const valueLabel = (value: string) => VALUE_LABELS[value] ?? value;
// Settings the server keeps as 1/0 that mean on/off.
const ONE_ZERO_SWITCHES = new Set(['auth.require_phone_verified']);
// What the table shows: words for on/off and choices, dots in big numbers (500.000), nothing for an empty value.
const displayValue = (row: { key: string; value: string | null }): string | null => {
  const value = row.value?.trim() ?? '';
  if (!value) return null;
  if (ONE_ZERO_SWITCHES.has(row.key) && (value === '1' || value === '0')) return value === '1' ? 'Bật' : 'Tắt';
  if (VALUE_LABELS[value]) return VALUE_LABELS[value];
  const isInt = /^-?\d+$/.test(value);
  const shown = isInt && Math.abs(Number(value)) >= 1000 ? Number(value).toLocaleString('vi-VN') : value;
  // Rates kept in basis points read as a percentage too: 150 is 1,5%.
  if (isInt && row.key.endsWith('_bps')) return `${shown} (${(Number(value) / 100).toLocaleString('vi-VN')}%)`;
  // Ban lengths kept in hours also read in days when whole: 168 is 7 ngày.
  if (isInt && /^reputation\.penalty_\d_hours$/.test(row.key)) {
    const hours = Number(value);
    return hours >= 24 && hours % 24 === 0 ? `${shown} giờ (${hours / 24} ngày)` : `${shown} giờ`;
  }
  const unit = unitOf(row.key);
  if (isInt && row.key === 'ai.timeout_ms' && Number(value) % 1000 === 0) return `${shown} ms (${Number(value) / 1000} giây)`;
  return isInt && unit ? `${shown}${unit}` : shown;
};
function unitOf(key: string): string {
  if (/_vnd$|^wallet\.minimum_balance$|^warranty\.replacement_(labor_cap|visit_fee)$/.test(key)) return ' ₫';
  if (key.endsWith('_pct')) return '%';
  if (key.endsWith('_minutes')) return ' phút';
  if (key.endsWith('_hours')) return ' giờ';
  if (key.endsWith('_days') || key === 'office.visit_days_ahead') return ' ngày';
  if (key.endsWith('_months')) return ' tháng';
  if (key.endsWith('_meters')) return ' m';
  if (key.endsWith('_mb')) return ' MB';
  if (key.endsWith('_points')) return ' điểm';
  if (key.endsWith('.min_count')) return ' ảnh';
  if (key === 'parts.reference_ratio_flag' || key === 'office.max_missed_visits') return ' lần';
  if (key === 'ai.rate_limit_per_user_per_hour') return ' lần/giờ';
  return '';
}
const foldText = (value: string) => toBankAccountName(value).toLowerCase();

// PO 25/12/2026: settings grouped by what they are about, each group with one plain line.
type ConfigCategory = 'ALL' | 'MONEY' | 'ORDER' | 'PHOTOS_PARTS' | 'WARRANTY' | 'REPUTATION' | 'OFFICE' | 'COOPERATION' | 'AI' | 'OTHER';
const selectedCategory = ref<ConfigCategory>('ALL');
const CATEGORY_GROUPS: { key: Exclude<ConfigCategory, 'ALL'>; label: string; hint: string }[] = [
  { key: 'MONEY', label: 'Chi phí và thanh toán', hint: 'Hoa hồng, phí sàn, phí kiểm tra, khoản đảm bảo và cách thu tiền.' },
  { key: 'ORDER', label: 'Nhận đơn và đến nơi', hint: 'Lời mời thợ, giờ xuất phát, xác nhận đã đến nơi và xác thực số điện thoại.' },
  { key: 'PHOTOS_PARTS', label: 'Ảnh và linh kiện', hint: 'Ảnh thợ phải chụp và các mức báo quản lý khi linh kiện thợ khai có dấu hiệu bất thường.' },
  { key: 'WARRANTY', label: 'Bảo hành', hint: 'Thời hạn bảo hành và thời gian thợ, khách, quản lý phải xử lý yêu cầu bảo hành.' },
  { key: 'REPUTATION', label: 'Điểm uy tín và xử phạt', hint: 'Số điểm bị trừ khi vi phạm và các mức tạm khoá theo điểm.' },
  { key: 'OFFICE', label: 'Lịch lên trụ sở', hint: 'Đặt lịch thợ lên trụ sở nộp hồ sơ và số lần được vắng.' },
  { key: 'COOPERATION', label: 'Hợp tác kỹ thuật viên', hint: 'Khi thợ dừng hợp tác với FixHome.' },
  { key: 'AI', label: 'AI chẩn đoán', hint: 'Giới hạn khi khách hỏi AI. AI lỗi không chặn việc đặt lịch.' },
  { key: 'OTHER', label: 'Khác', hint: '' },
];
const CATEGORY_PILLS: { key: ConfigCategory; label: string }[] = [
  { key: 'ALL', label: 'Tất cả' },
  ...CATEGORY_GROUPS.filter((g) => g.key !== 'OTHER').map(({ key, label }) => ({ key, label })),
];
const MONEY_KEYS = new Set(['commission.rate_bps', 'parts.warranty_ops_fee_bps', 'payment.mode', 'wallet.minimum_balance']);
function categoryOf(key: string): Exclude<ConfigCategory, 'ALL'> {
  if (COOPERATION_KEYS.includes(key) || key.startsWith('technician.cooperation_')) return 'COOPERATION';
  if (MONEY_KEYS.has(key) || key.startsWith('inspection_fee.') || key.startsWith('booking_guarantee.') || key.startsWith('commission.')) return 'MONEY';
  if (key.startsWith('matching.') || key.startsWith('geofence.') || key.startsWith('order.') || key.startsWith('invitation_contact.')
    || key.startsWith('auth.') || key.startsWith('additional_cost.')) return 'ORDER';
  if (key.startsWith('evidence.') || key.startsWith('parts.')) return 'PHOTOS_PARTS';
  if (key === 'reputation.warranty_violation_points') return 'REPUTATION';
  if (key.startsWith('warranty.')) return 'WARRANTY';
  if (key.startsWith('strike.') || key.includes('suspension') || key.startsWith('cancel.') || key.startsWith('reputation.')) return 'REPUTATION';
  if (key.startsWith('office.')) return 'OFFICE';
  if (key.startsWith('ai.')) return 'AI';
  return 'OTHER';
}

const searchQuery = ref('');
const loadFailed = ref(false);
const remoteConfigs = ref<AdminConfigItem[]>([]);
const loading = ref(true);
const error = ref('');
const successMessage = ref('');

const configRows = computed<ConfigRow[]>(() => {
  const remoteByKey = new Map(remoteConfigs.value.map((config) => [config.key, config]));
  const knownKeys = new Set(configDefinitions.map((definition) => definition.key));
  const knownRows = configDefinitions.map((definition) => {
    const remote = remoteByKey.get(definition.key);
    return {
      ...definition,
      ...(remote ?? {}),
      value: remote?.value ?? null,
      // The Vietnamese wording here wins over the server's internal description.
      description: definition.description || remote?.description || '',
      effectStatus: remote?.effectStatus ?? definition.effectStatus,
      consumerEvidence: remote?.consumerEvidence ?? definition.consumerEvidence ?? null,
      updatedAt: remote?.updatedAt ?? '',
      available: Boolean(remote),
    };
  });
  const unknownRows = remoteConfigs.value
    .filter((config) => !knownKeys.has(config.key))
    .map((config) => ({
      key: config.key,
      value: config.value,
      valueType: config.valueType,
      effectStatus: config.effectStatus ?? 'NOT_IMPLEMENTED',
      description: REMOTE_DESCRIPTIONS[config.key] || config.description || 'Tham số khác',
      consumerEvidence: config.consumerEvidence,
      updatedAt: config.updatedAt,
      available: true,
      ...(REMOTE_CHOICES[config.key] ? { enumValues: REMOTE_CHOICES[config.key] } : {}),
      ...SERVER_LIMITS[config.key],
    }));
  // W-2: "ban kinh" finds "Bán kính".
  const query = foldText(searchQuery.value.trim());
  // PO 12/11/2026: a setting the server does not apply yet (TO_WIRE, NOT_IMPLEMENTED,
  // STALE_REVIEW) would save and change nothing, so the page lists only applied settings.
  return [...knownRows, ...unknownRows].filter((row) =>
    row.available && row.effectStatus === 'ACTIVE'
    && (selectedCategory.value === 'ALL' || categoryOf(row.key) === selectedCategory.value)
    && (!query || foldText(`${row.key} ${row.description} ${STATUS_LABELS[row.effectStatus] ?? ''}`).includes(query)),
  );
});

/** A saved setting that changes nothing because of another one is said on the row, before anybody relies on it. */
function noEffectNotice(key: string): string {
  const valueOf = (other: string) => remoteConfigs.value.find((config) => config.key === other)?.value;
  if (key === 'booking_guarantee.cohort' && valueOf('booking_guarantee.enabled') === 'false') {
    return 'Chưa có tác dụng: khoản đảm bảo khi đặt lịch đang Tắt nên không khách nào được mời, kể cả khi chọn "Tất cả khách". Hãy Bật mục đó trước.';
  }
  if (key === 'technician.cooperation_reserve_live' && valueOf(key) === 'on' && valueOf('wallet.technician_cooperation_security_reserve_vnd') === '0') {
    return 'Đang Bật nhưng chưa giữ đồng nào vì số tiền giữ là 0. Hãy đặt số tiền giữ.';
  }
  return '';
}

// One table per group, groups in a fixed order; an empty group is not shown.
const configSections = computed(() => CATEGORY_GROUPS
  .map((group) => ({ ...group, rows: configRows.value.filter((row) => categoryOf(row.key) === group.key) }))
  .filter((group) => group.rows.length > 0));

const loadConfigs = async () => {
  loading.value = true;
  error.value = '';
  loadFailed.value = false;
  try {
    remoteConfigs.value = await adminConfigApi.getConfigs();
  } catch (reason) {
    remoteConfigs.value = [];
    loadFailed.value = true;
    error.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    loading.value = false;
  }
};

onMounted(() => {
  void loadConfigs();
});

const configToEdit = ref<ConfigRow | null>(null);
const editValue = ref('');
const showEditModal = ref(false);
const editDialog = ref<HTMLElement | null>(null);
const { onDialogKeydown: onEditKeydown } = useDialogFocus(
  editDialog,
  () => showEditModal.value,
  () => { if (!saveLoading.value) showEditModal.value = false; },
);
const saveLoading = ref(false);
const validationError = ref('');

const canEdit = (config: ConfigRow) =>
  config.available && config.effectStatus !== 'STALE_REVIEW' && config.effectStatus !== 'NOT_IMPLEMENTED';

const openEdit = (config: ConfigRow) => {
  if (!canEdit(config) || config.value === null) return;
  configToEdit.value = config;
  editValue.value = config.value;
  validationError.value = '';
  showEditModal.value = true;
};

const PHONE_KEYS = new Set(['office.support_phone', 'support.hotline']);

const validateValue = (config: ConfigRow, value: string): string => {
  const trimmed = value.trim();
  // Số điện thoại hỗ trợ được để trống (không hiện nút gọi); có giá trị thì phải đúng dạng số điện thoại.
  if (PHONE_KEYS.has(config.key)) {
    const compact = trimmed.replace(/[\s.]/g, '');
    return compact === '' || /^(\+84|0)\d{9,10}$|^1[89]00\d{4,6}$/.test(compact)
      ? ''
      : 'Số điện thoại không hợp lệ. Ví dụ: 0901234567, +84901234567 hoặc 19001234.';
  }
  if (!trimmed) return 'Giá trị không được để trống.';
  if ((config.valueType === 'int' || config.valueType === 'bigint') && !/^-?\d+$/.test(trimmed)) {
    return 'Giá trị phải là số nguyên.';
  }
  if (config.valueType === 'boolean' && trimmed !== 'true' && trimmed !== 'false') {
    return 'Chỉ nhận Bật hoặc Tắt.';
  }
  if (config.valueType === 'enum' && config.enumValues && !config.enumValues.includes(trimmed)) {
    return `Chọn một trong: ${config.enumValues.map(valueLabel).join(', ')}.`;
  }
  if (config.maxLength !== undefined && trimmed.length > config.maxLength) return `Tối đa ${config.maxLength} ký tự.`;
  if (config.valueType === 'int' || config.valueType === 'bigint') {
    const numericValue = Number(trimmed);
    if (config.min !== undefined && numericValue < config.min) return `Giá trị tối thiểu là ${config.min}.`;
    if (config.max !== undefined && numericValue > config.max) return `Giá trị tối đa là ${config.max}.`;
  }
  return '';
};

const saveConfig = async () => {
  if (!configToEdit.value || saveLoading.value) return;
  validationError.value = validateValue(configToEdit.value, editValue.value);
  if (validationError.value) return;

  saveLoading.value = true;
  error.value = '';
  successMessage.value = '';
  try {
    const updated = await adminConfigApi.updateConfig(configToEdit.value.key, editValue.value.trim());
    const index = remoteConfigs.value.findIndex((config) => config.key === updated.key);
    if (index >= 0) remoteConfigs.value[index] = updated;
    else remoteConfigs.value.push(updated);
    successMessage.value = `Đã lưu "${configToEdit.value.description}".`;
    showEditModal.value = false;
    configToEdit.value = null;
  } catch (reason) {
    validationError.value = userFacingError(reason, 'Chưa lưu được tham số, vui lòng thử lại.');
  } finally {
    saveLoading.value = false;
  }
};

</script>

<template>
  <div class="space-y-5">
    <ConsolePageHeader
      class="animate-slide-up"
      title="Cấu hình hệ thống"
      artwork-src="/images/ui/console-system-config.png"
      :count="loading || error ? null : configRows.length"
    >
      <template #actions>
        <ConsoleMoreMenu>
          <ConsoleMenuItem :disabled="loading" @click="loadConfigs">Làm mới</ConsoleMenuItem>
        </ConsoleMoreMenu>
      </template>
    </ConsolePageHeader>

    <div class="animate-slide-up-delay-1 rounded-[var(--radius-md)] border border-ink-200/90 bg-white p-3 shadow-(--shadow-e1) flex flex-wrap items-center justify-between gap-2.5">
      <ConsoleSearch v-model="searchQuery" placeholder="Tìm tham số" label="Tìm tham số cấu hình" />
      <div class="inline-flex flex-wrap items-center gap-1 rounded-xl bg-ink-100 p-1" role="group" aria-label="Nhóm tham số">
        <button
          v-for="cat in CATEGORY_PILLS"
          :key="cat.key"
          type="button"
          class="h-8 rounded-lg px-3 text-xs font-medium transition-[background-color,color,box-shadow] duration-150 cursor-pointer"
          :class="selectedCategory === cat.key ? 'bg-white text-brand-700 font-semibold shadow-2xs' : 'text-ink-600 hover:text-ink-900'"
          @click="selectedCategory = cat.key"
        >
          {{ cat.label }}
        </button>
      </div>
    </div>

    <Transition name="fh-fade-slide">
      <p v-if="successMessage" class="rounded-[var(--radius-sm)] border border-success-200 bg-success-50 px-4 py-3 text-sm text-success-800" role="status">
        {{ successMessage }}
      </p>
    </Transition>
    <Transition name="fh-fade-slide">
      <p v-if="error && !loadFailed" class="rounded-[var(--radius-sm)] border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-800" role="alert">{{ error }}</p>
    </Transition>

    <div class="animate-slide-up-delay-2">
      <ConsoleLoadError v-if="loadFailed" :message="error" @retry="loadConfigs" />
      <ConsoleTable
        v-else-if="loading || configSections.length === 0"
        :columns="columns"
        :rows="configRows"
        :loading="loading"
        :row-key="(row) => row.key"
        empty-text="Không có tham số phù hợp."
      />
      <div v-else class="space-y-6">
        <section v-for="section in configSections" :key="section.key" :aria-labelledby="`config-group-${section.key}`" class="space-y-2" :data-testid="`config-group-${section.key}`">
          <div class="px-1">
            <h2 :id="`config-group-${section.key}`" class="text-sm font-semibold text-ink-900">{{ section.label }} <span class="font-normal text-ink-500">({{ section.rows.length }})</span></h2>
            <p v-if="section.hint" class="text-xs text-ink-500 text-pretty">{{ section.hint }}</p>
          </div>
          <ConsoleTable :columns="columns" :rows="section.rows" :row-key="(row) => row.key" empty-text="Không có tham số phù hợp.">
          <template #cell-description="{ row }">
            <div class="max-w-xl space-y-1">
              <p class="font-medium text-ink-900 text-pretty">{{ row.description }}</p>
              <p v-if="row.help" class="text-xs text-ink-500 text-pretty">{{ row.help }}</p>
              <p v-if="noEffectNotice(row.key)" class="rounded-lg border border-warning-200 bg-warning-50 px-2.5 py-1.5 text-xs text-warning-800 text-pretty" role="status" :data-testid="`config-no-effect-${row.key}`">{{ noEffectNotice(row.key) }}</p>
            </div>
          </template>
          <template #cell-value="{ row }">
            <span v-if="displayValue(row) !== null" class="inline-flex items-center whitespace-nowrap rounded-lg border border-ink-200/80 bg-ink-50 px-2.5 py-1 font-num text-xs font-semibold text-ink-900">{{ displayValue(row) }}</span>
            <span v-else class="whitespace-nowrap text-ink-400">Chưa có</span>
          </template>
          <template #cell-actions="{ row }">
            <FhButton v-if="canEdit(row)" variant="secondary" size="sm" @click="openEdit(row)">
              <Pencil :size="13" aria-hidden="true" /> Sửa
            </FhButton>
          </template>
          </ConsoleTable>
        </section>
      </div>
    </div>

    <Transition name="fh-modal">
      <div
        v-if="showEditModal"
        ref="editDialog"
        class="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/50 p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="config-edit-title"
        @click.self="!saveLoading && (showEditModal = false)"
        @keydown="onEditKeydown"
      >
        <form class="fh-modal-panel bg-white rounded-[var(--radius-lg)] border border-ink-200/90 max-w-md w-full p-6 shadow-(--shadow-e3) space-y-4" @submit.prevent="saveConfig">
          <div class="flex items-start justify-between gap-3">
            <h3 id="config-edit-title" class="text-base font-semibold text-ink-900 text-pretty">{{ configToEdit?.description }}</h3>
            <button type="button" class="rounded-lg p-1 text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-900 cursor-pointer" aria-label="Đóng" @click="showEditModal = false">
              <X :size="18" aria-hidden="true" />
            </button>
          </div>
          <label :class="consoleLabel" for="config-value">
            Giá trị mới
            <select v-if="configToEdit?.enumValues?.length" id="config-value" v-model="editValue" data-autofocus :class="consoleField">
              <option v-for="option in configToEdit.enumValues" :key="option" :value="option">{{ valueLabel(option) }}</option>
            </select>
            <input v-else id="config-value" v-model="editValue" data-autofocus type="text" :class="consoleField" class="font-num" />
          </label>
          <p v-if="configToEdit && (configToEdit.min !== undefined || configToEdit.max !== undefined)" class="inline-block rounded-lg bg-ink-50 px-2.5 py-1 text-xs text-ink-600 border border-ink-200/70">
            Giới hạn: <span class="font-num font-medium text-ink-900">{{ configToEdit.min ?? '—' }}</span> đến <span class="font-num font-medium text-ink-900">{{ configToEdit.max ?? '—' }}</span>
          </p>
          <p v-if="configToEdit?.help" class="text-xs text-ink-500" data-testid="config-help">{{ configToEdit.help }}</p>
          <p v-if="configToEdit && noEffectNotice(configToEdit.key)" class="rounded-lg border border-warning-200 bg-warning-50 px-2.5 py-1.5 text-xs text-warning-800 text-pretty">{{ noEffectNotice(configToEdit.key) }}</p>
          <p v-if="validationError" class="text-sm text-danger-600" role="alert">{{ validationError }}</p>
          <div class="flex justify-end gap-2 pt-1">
            <FhButton variant="secondary" size="sm" :disabled="saveLoading" @click="showEditModal = false">Huỷ</FhButton>
            <FhButton type="submit" variant="primary" size="sm" :loading="saveLoading">Lưu</FhButton>
          </div>
        </form>
      </div>
    </Transition>
  </div>
</template>
