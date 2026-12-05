<script setup lang="ts">
/**
 * Cloudflare Turnstile (SEP-184, 05/12/2026).
 *
 * Shown on sign-up, forgot password, and sign-in after a few wrong passwords.
 * Most people only see a box that ticks itself. `token()` gives one fresh code
 * per request (a code works once) and prepares the next.
 *
 * Without VITE_TURNSTILE_SITE_KEY nothing is shown and `token()` gives ''. When
 * Cloudflare cannot be loaded (blocked network), `token()` gives null and the
 * request goes without a captcha, like the mobile app: signing up must not get
 * stuck because of the captcha.
 */
import { onBeforeUnmount, onMounted, ref } from 'vue';

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim();

type Turnstile = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let scriptPromise: Promise<Turnstile | null> | null = null;
function loadScript(): Promise<Turnstile | null> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.defer = true;
    const timer = window.setTimeout(() => resolve(window.turnstile ?? null), 10000);
    script.onload = () => {
      window.clearTimeout(timer);
      resolve(window.turnstile ?? null);
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      scriptPromise = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

const host = ref<HTMLElement | null>(null);
const unavailable = ref(false);
let api: Turnstile | null = null;
let widgetId: string | null = null;
let current = '';
let waiting: Array<(value: string | null) => void> = [];

const settle = (value: string | null) => {
  const list = waiting;
  waiting = [];
  list.forEach((resolve) => resolve(value));
};

onMounted(async () => {
  if (!SITE_KEY || !host.value) return;
  api = await loadScript();
  if (!api || !host.value) {
    unavailable.value = true;
    settle(null);
    return;
  }
  widgetId = api.render(host.value, {
    sitekey: SITE_KEY,
    language: 'vi',
    theme: 'light',
    callback: (value: string) => {
      current = value;
      settle(value);
    },
    'expired-callback': () => {
      current = '';
    },
    'error-callback': () => {
      current = '';
      return false;
    },
  });
});

onBeforeUnmount(() => {
  if (api && widgetId) api.remove(widgetId);
  settle(null);
});

/** A code for one request: '' when no captcha is configured, null when Cloudflare is unreachable. */
async function token(): Promise<string | null> {
  if (!SITE_KEY) return '';
  if (unavailable.value) return null;
  const value =
    current ||
    (await new Promise<string | null>((resolve) => {
      waiting.push(resolve);
      // Not ticked in time: send without a code; the server answers "please confirm".
      window.setTimeout(() => resolve(current || ''), 60000);
    }));
  current = '';
  if (api && widgetId) api.reset(widgetId);
  return value;
}

defineExpose({ token, enabled: Boolean(SITE_KEY) });
</script>

<template>
  <div v-if="SITE_KEY" class="flex flex-col items-center gap-1">
    <div ref="host" class="min-h-[65px]" />
    <p v-if="unavailable" class="text-[12px] text-slate-500">
      Không tải được bước xác nhận chống người máy, bạn vẫn có thể tiếp tục.
    </p>
  </div>
</template>
