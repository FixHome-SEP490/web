<script setup lang="ts">
/**
 * Admin: "Giám sát bảo mật" (SEP-184, 05/12/2026).
 *
 * What the API has refused, who is blocked right now, logins, the assistant's
 * allowance and server errors, from the API's own memory since it last started.
 * Refreshes every 15 seconds while the tab is open. Lasting records (blocks,
 * releases, alerts) are in "Nhật ký thao tác", filtered to "Bảo mật".
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import ConsolePageHeader from '../../../components/console/ConsolePageHeader.vue';
import ConsoleLoadError from '../../../components/console/ConsoleLoadError.vue';
import ConsoleMoreMenu from '../../../components/console/ConsoleMoreMenu.vue';
import ConsoleMenuItem from '../../../components/console/ConsoleMenuItem.vue';
import ConsoleStatCard from '../../../components/console/ConsoleStatCard.vue';
import ConsoleTabs from '../../../components/console/ConsoleTabs.vue';
import SecurityBarChart from '../../../components/console/SecurityBarChart.vue';
import { CONSOLE_LOAD_ERROR, consoleField } from '../../../components/console/console-ui';
import { roleLabel } from '../../../components/console/console-labels';
import { userFacingError } from '../../../utils/user-facing-error';
import { vnDateTimeString } from '../../../utils/vn-time';
import {
  adminSecurityApi,
  type SecurityBlock,
  type SecurityError,
  type SecurityEvent,
  type SecurityOverview,
  type SecurityPoint,
  type SecurityTopRow,
} from '../../../api/admin-security.api';

const REFRESH_MS = 15_000;

type SecurityTab = 'blocks' | 'top' | 'events' | 'errors';

const eventLabels: Record<string, string> = {
  rate_limited: 'Gọi quá nhanh',
  temp_blocked: 'Bị chặn tạm',
  login_failed: 'Sai mật khẩu',
  register: 'Đăng ký',
  login_locked: 'Khoá đăng nhập',
  captcha_failed: 'Captcha không đạt',
  captcha_unreachable: 'Không gọi được Cloudflare',
  ai_quota: 'Hết lượt trợ lý AI',
  ai_blocked: 'Chặn trợ lý AI',
  admin_unblock: 'Quản trị gỡ chặn',
  anomaly: 'Bất thường',
};
const kindLabels: Record<SecurityBlock['kind'], string> = {
  account: 'Toàn bộ chức năng',
  login: 'Đăng nhập',
  ai: 'Trợ lý AI',
};

const hours = ref<1 | 6 | 24>(24);
const tab = ref<SecurityTab>('blocks');
const topBy = ref<'ip' | 'user' | 'route'>('ip');
const eventType = ref('');

const overview = ref<SecurityOverview | null>(null);
const series = ref<SecurityPoint[]>([]);
const blocks = ref<SecurityBlock[]>([]);
const top = ref<SecurityTopRow[]>([]);
const events = ref<SecurityEvent[]>([]);
const errors = ref<SecurityError[]>([]);
const loading = ref(true);
const error = ref('');
const releasing = ref('');

let latest = 0;
const load = async () => {
  const id = ++latest;
  error.value = '';
  try {
    const [o, s, b, t, e, x] = await Promise.all([
      adminSecurityApi.overview(),
      adminSecurityApi.timeseries(hours.value, [...SERIES_COUNTERS]),
      adminSecurityApi.blocks(),
      adminSecurityApi.top(topBy.value, hours.value),
      adminSecurityApi.events({ type: eventType.value || undefined, hours: hours.value, limit: 200 }),
      adminSecurityApi.errors(),
    ]);
    if (id !== latest) return;
    overview.value = o;
    series.value = s;
    blocks.value = b;
    top.value = t;
    events.value = e;
    errors.value = x;
  } catch (reason) {
    if (id !== latest) return;
    error.value = userFacingError(reason, CONSOLE_LOAD_ERROR);
  } finally {
    if (id === latest) loading.value = false;
  }
};

let timer: ReturnType<typeof setInterval> | undefined;
const tick = () => {
  if (document.visibilityState === 'visible') void load();
};
onMounted(() => {
  void load();
  timer = setInterval(tick, REFRESH_MS);
  document.addEventListener('visibilitychange', tick);
});
onBeforeUnmount(() => {
  clearInterval(timer);
  document.removeEventListener('visibilitychange', tick);
});
watch([hours, topBy, eventType], () => void load());

const release = async (row: SecurityBlock) => {
  releasing.value = row.subject;
  try {
    await adminSecurityApi.release(row.subject);
    toast.success('Đã gỡ chặn.');
    await load();
  } catch (reason) {
    toast.error(userFacingError(reason, 'Không gỡ chặn được, vui lòng thử lại.'));
  } finally {
    releasing.value = '';
  }
};

const SERIES_COUNTERS = ['requests', 'status429', 'loginFailed', 'status5xx', 'loginOk', 'aiAsk', 'aiAnalyze', 'aiRefused'] as const;
const fmt = (n: number | undefined) => new Intl.NumberFormat('vi-VN').format(n ?? 0);
const at = (iso: string) => vnDateTimeString(iso);
const pointsOf = (key: 'requests' | 'status429' | 'loginFailed' | 'status5xx') =>
  series.value.map((p) => ({ start: p.start, value: p[key] ?? 0 }));

// The cards add up the same 5-minute series the charts draw, for the range picked above. They used to show the
// server's separate 24-hour total, whose window starts one bucket earlier and which is read at another instant:
// the card said 1.810 calls while the chart under it said 1.804, and picking 1 or 6 hours changed only the charts.
const sum = computed(() => {
  const total = Object.fromEntries(SERIES_COUNTERS.map((k) => [k, 0])) as Record<(typeof SERIES_COUNTERS)[number], number>;
  for (const point of series.value) for (const k of SERIES_COUNTERS) total[k] += point[k] ?? 0;
  return total;
});
const rangeLabel = computed(() => `${hours.value} giờ`);
const health = computed(() => overview.value?.health);
const uptime = computed(() => {
  const s = health.value?.uptimeSeconds ?? 0;
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d} ngày ${h} giờ` : h ? `${h} giờ ${m} phút` : `${m} phút`;
});
const who = (row: { subject: string }) => {
  if (row.subject.startsWith('ip:')) return `Địa chỉ ${row.subject.slice(3)}`;
  if (row.subject.startsWith('login:')) return row.subject.slice(6).replace(/^(login|forgot|reset):/, '').replace('|', ' từ ');
  return row.subject;
};

const tabs = computed(() => [
  { key: 'blocks' as const, label: 'Đang chặn', count: blocks.value.length },
  { key: 'top' as const, label: 'Bị từ chối nhiều nhất' },
  { key: 'events' as const, label: 'Sự kiện', count: events.value.length },
  { key: 'errors' as const, label: 'Lỗi máy chủ', count: errors.value.length },
]);
</script>

<template>
  <div class="space-y-5">
    <ConsolePageHeader class="animate-slide-up" title="Giám sát bảo mật">
      <template #badges>
        <span class="whitespace-nowrap rounded bg-ink-100 px-2 py-0.5 text-xs font-medium text-ink-600">Tự làm mới 15 giây</span>
      </template>
      <template #actions>
        <select v-model.number="hours" :class="consoleField" aria-label="Khoảng thời gian">
          <option :value="1">1 giờ qua</option>
          <option :value="6">6 giờ qua</option>
          <option :value="24">24 giờ qua</option>
        </select>
        <ConsoleMoreMenu>
          <ConsoleMenuItem @click="load">Làm mới</ConsoleMenuItem>
        </ConsoleMoreMenu>
      </template>
    </ConsolePageHeader>

    <ConsoleLoadError v-if="error && !overview" :message="error" @retry="load" />

    <template v-else>
      <!-- Alerts -->
      <section aria-label="Cảnh báo" class="animate-slide-up-delay-1">
        <div
          v-if="overview && overview.anomalies.length === 0"
          class="flex items-center gap-2 rounded-[var(--radius-md)] border border-success-200 bg-success-50 px-4 py-3 text-sm text-success-800"
        >
          <CheckCircle2 :size="16" aria-hidden="true" />
          Không có dấu hiệu bất thường.
        </div>
        <ul v-else-if="overview" class="space-y-2">
          <li
            v-for="a in overview.anomalies"
            :key="a.code + (a.subject ?? '')"
            class="flex items-start gap-2 rounded-[var(--radius-md)] border px-4 py-3 text-sm"
            :class="a.level === 'high' ? 'border-danger-200 bg-danger-50 text-danger-800' : 'border-warning-200 bg-warning-50 text-warning-800'"
          >
            <ShieldAlert v-if="a.level === 'high'" :size="16" class="mt-0.5 shrink-0" aria-hidden="true" />
            <AlertTriangle v-else :size="16" class="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              <b>{{ a.level === 'high' ? 'Nghiêm trọng' : 'Cần chú ý' }}:</b> {{ a.message }}
              <span class="whitespace-nowrap font-num text-xs opacity-80"> · từ {{ at(a.since) }}</span>
            </span>
          </li>
        </ul>
      </section>

      <!-- Same range and same series as the charts below -->
      <section class="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" :aria-label="`Số liệu ${rangeLabel}`">
        <ConsoleStatCard compact label="Lượt gọi API" :value="fmt(sum.requests)" :sublabel="rangeLabel" :loading="loading" />
        <ConsoleStatCard compact label="Bị từ chối vì gọi nhanh" :value="fmt(sum.status429)" :sublabel="rangeLabel" tone="warning" :loading="loading" />
        <ConsoleStatCard compact label="Đang bị chặn" :value="fmt(overview?.activeBlocks)" sublabel="ngay lúc này" tone="danger" :loading="loading" />
        <ConsoleStatCard compact label="Đăng nhập sai" :value="fmt(sum.loginFailed)" :sublabel="`đúng ${fmt(sum.loginOk)}`" :loading="loading" />
        <ConsoleStatCard compact label="Trợ lý AI" :value="fmt(sum.aiAsk + sum.aiAnalyze)" :sublabel="`từ chối ${fmt(sum.aiRefused)}`" :loading="loading" />
        <ConsoleStatCard compact label="Lỗi máy chủ" :value="fmt(sum.status5xx)" :sublabel="rangeLabel" tone="danger" :loading="loading" />
      </section>

      <!-- Health -->
      <section v-if="overview && health" class="flex flex-wrap gap-x-5 gap-y-1.5 rounded-[var(--radius-md)] border border-ink-200/90 bg-white px-4 py-3 text-xs text-ink-600 shadow-(--shadow-e1)" aria-label="Tình trạng">
        <span>Thời gian phản hồi: <b class="font-num text-ink-900">{{ overview.latency.p50 }} ms</b> (trung vị), <b class="font-num text-ink-900">{{ overview.latency.p95 }} ms</b> (95%)</span>
        <span>Trợ lý AI: <b :class="health.aiAvailable ? 'text-success-700' : 'text-danger-700'">{{ health.aiAvailable ? 'đang chạy' : 'đang tắt' }}</b></span>
        <span>Captcha: <b class="text-ink-900">{{ health.captchaConfigured ? 'đã bật' : 'chưa cấu hình' }}</b></span>
        <span>Khoá gọi AI: <b class="text-ink-900">{{ health.aiKeyConfigured ? 'đã bật' : 'chưa cấu hình' }}</b></span>
        <span>Máy chủ chạy được: <b class="text-ink-900">{{ uptime }}</b>, bộ nhớ <b class="font-num text-ink-900">{{ health.memoryMb }} MB</b></span>
        <span>Số liệu tính từ {{ at(overview.startedAt) }}</span>
      </section>

      <!-- Charts -->
      <section class="grid gap-3 lg:grid-cols-2" aria-label="Biểu đồ theo 5 phút">
        <SecurityBarChart title="Lượt gọi API mỗi 5 phút" :points="pointsOf('requests')" />
        <SecurityBarChart title="Bị từ chối vì gọi nhanh (429) mỗi 5 phút" :points="pointsOf('status429')" tone="danger" />
        <SecurityBarChart title="Đăng nhập sai mỗi 5 phút" :points="pointsOf('loginFailed')" tone="danger" />
        <SecurityBarChart title="Lỗi máy chủ mỗi 5 phút" :points="pointsOf('status5xx')" tone="danger" />
      </section>

      <!-- Details -->
      <section class="space-y-3">
        <ConsoleTabs v-model="tab" :tabs="tabs" aria-label="Chi tiết" />

        <div v-if="tab === 'blocks'" class="overflow-x-auto rounded-[var(--radius-md)] border border-ink-200/90 bg-white shadow-(--shadow-e1)">
          <p v-if="!blocks.length" class="px-4 py-6 text-center text-sm text-ink-500">Không ai đang bị chặn.</p>
          <table v-else class="w-full text-sm">
            <thead class="bg-ink-50 text-left text-xs text-ink-500">
              <tr><th class="px-4 py-2">Ai</th><th class="px-4 py-2">Chặn</th><th class="px-4 py-2">Lý do</th><th class="px-4 py-2">Đến</th><th class="px-4 py-2" /></tr>
            </thead>
            <tbody class="divide-y divide-ink-100">
              <tr v-for="b in blocks" :key="b.kind + b.subject">
                <td class="px-4 py-2.5">
                  <template v-if="b.user">
                    <div class="font-medium text-ink-900">{{ b.user.fullName || b.user.email }}</div>
                    <div class="text-xs text-ink-500">{{ roleLabel(b.user.role) }} · {{ b.user.email }}</div>
                  </template>
                  <span v-else class="break-all font-num text-ink-800">{{ who(b) }}</span>
                  <div v-if="b.ip" class="font-num text-xs text-ink-400">IP {{ b.ip }}</div>
                </td>
                <td class="whitespace-nowrap px-4 py-2.5 text-ink-700">{{ kindLabels[b.kind] }}</td>
                <td class="px-4 py-2.5 text-ink-700">{{ b.reason }}</td>
                <td class="whitespace-nowrap px-4 py-2.5 font-num text-ink-700">{{ at(b.until) }}</td>
                <td class="px-4 py-2.5 text-right">
                  <button
                    type="button"
                    class="h-8 whitespace-nowrap rounded-[var(--radius-sm)] border border-ink-200 bg-white px-3 text-xs font-semibold text-ink-800 transition-colors hover:bg-ink-50 disabled:opacity-50 cursor-pointer"
                    :disabled="releasing === b.subject"
                    @click="release(b)"
                  >
                    Gỡ chặn
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-else-if="tab === 'top'" class="space-y-2">
          <select v-model="topBy" :class="consoleField" aria-label="Xếp theo">
            <option value="ip">Theo địa chỉ IP</option>
            <option value="user">Theo tài khoản</option>
            <option value="route">Theo chức năng (đường dẫn)</option>
          </select>
          <div class="overflow-x-auto rounded-[var(--radius-md)] border border-ink-200/90 bg-white shadow-(--shadow-e1)">
            <p v-if="!top.length" class="px-4 py-6 text-center text-sm text-ink-500">Chưa có lượt bị từ chối nào.</p>
            <table v-else class="w-full text-sm">
              <thead class="bg-ink-50 text-left text-xs text-ink-500"><tr><th class="px-4 py-2">{{ topBy === 'ip' ? 'Địa chỉ' : topBy === 'user' ? 'Tài khoản' : 'Đường dẫn' }}</th><th class="px-4 py-2 text-right">Lượt bị từ chối</th></tr></thead>
              <tbody class="divide-y divide-ink-100">
                <tr v-for="r in top" :key="r.key"><td class="break-all px-4 py-2 font-num text-ink-800">{{ r.key }}</td><td class="px-4 py-2 text-right font-num text-ink-900">{{ fmt(r.count) }}</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-else-if="tab === 'events'" class="space-y-2">
          <select v-model="eventType" :class="consoleField" aria-label="Loại sự kiện">
            <option value="">Mọi sự kiện</option>
            <option v-for="(label, key) in eventLabels" :key="key" :value="key">{{ label }}</option>
          </select>
          <div class="overflow-x-auto rounded-[var(--radius-md)] border border-ink-200/90 bg-white shadow-(--shadow-e1)">
            <p v-if="!events.length" class="px-4 py-6 text-center text-sm text-ink-500">Chưa có sự kiện nào.</p>
            <table v-else class="w-full text-sm">
              <thead class="bg-ink-50 text-left text-xs text-ink-500"><tr><th class="px-4 py-2">Lúc</th><th class="px-4 py-2">Sự kiện</th><th class="px-4 py-2">Ai</th><th class="px-4 py-2">Đường dẫn</th><th class="px-4 py-2">Chi tiết</th></tr></thead>
              <tbody class="divide-y divide-ink-100">
                <tr v-for="(e, i) in events" :key="e.at + i">
                  <td class="whitespace-nowrap px-4 py-2 font-num text-ink-600">{{ at(e.at) }}</td>
                  <td class="whitespace-nowrap px-4 py-2 text-ink-800">{{ eventLabels[e.type] ?? e.type }}</td>
                  <td class="break-all px-4 py-2 font-num text-xs text-ink-700">{{ e.subject }}<span v-if="e.ip && !e.subject.includes(e.ip)"> · {{ e.ip }}</span></td>
                  <td class="break-all px-4 py-2 font-num text-xs text-ink-600">{{ e.route || '—' }}</td>
                  <td class="break-all px-4 py-2 text-xs text-ink-600">{{ e.detail || '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-else class="overflow-x-auto rounded-[var(--radius-md)] border border-ink-200/90 bg-white shadow-(--shadow-e1)">
          <p v-if="!errors.length" class="px-4 py-6 text-center text-sm text-ink-500">Không có lỗi máy chủ nào.</p>
          <table v-else class="w-full text-sm">
            <thead class="bg-ink-50 text-left text-xs text-ink-500"><tr><th class="px-4 py-2">Lúc</th><th class="px-4 py-2">Đường dẫn</th><th class="px-4 py-2">Mã</th><th class="px-4 py-2">Nội dung</th></tr></thead>
            <tbody class="divide-y divide-ink-100">
              <tr v-for="(x, i) in errors" :key="x.at + i">
                <td class="whitespace-nowrap px-4 py-2 font-num text-ink-600">{{ at(x.at) }}</td>
                <td class="break-all px-4 py-2 font-num text-xs text-ink-700">{{ x.method }} {{ x.route }}</td>
                <td class="px-4 py-2 font-num text-ink-800">{{ x.status }}</td>
                <td class="break-all px-4 py-2 text-xs text-ink-600">{{ x.message }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <p class="text-xs text-ink-500">
          Các lần chặn, gỡ chặn và cảnh báo được lưu lâu dài ở
          <RouterLink :to="{ name: 'admin-audit-logs', query: { resourceType: 'security' } }" class="font-semibold text-brand-700 hover:underline">Nhật ký thao tác</RouterLink>.
        </p>
      </section>
    </template>
  </div>
</template>
