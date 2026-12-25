import { computed, onBeforeUnmount, ref } from 'vue';
import { bookingGuaranteeApi } from '../api/booking-guarantee.api';
import { customerWalletApi } from '../api/customer-wallet.api';
import { guaranteeError, type GuaranteePolicy } from '../utils/guarantee';
import { forgetGuaranteeReturn, rememberGuaranteeReturn } from '../utils/guarantee-return';
import { userFacingError } from '../utils/user-facing-error';

/**
 * The optional guarantee of one booking request. "Không cần đảm bảo" is the default and never blocks.
 * "Not offered" shows nothing. A policy that could not be read is said (`failed`), with a retry; booking stays open.
 */
export function useBookingGuarantee(options: {
  /** Where the wallet page of the top-up tab leads back to when it cannot close itself. */
  returnPath: () => string;
  /** Runs once the top-up tab is opened, e.g. to save the form as a draft. */
  beforeTopUp?: () => void | Promise<void>;
}) {
  const policy = ref<GuaranteePolicy | null>(null);
  const chosen = ref(false);
  const checking = ref(false);
  /** The policy could not be read and nothing is known about it: the choice is missing, not withdrawn. */
  const failed = ref(false);
  const notice = ref('');
  /** Tell the customer that an invited technician may call or message: only when the server says it is on. */
  const contactNotice = ref(false);
  const topUpBusy = ref(false);
  const topUpError = ref('');
  /** VNPay page to open by hand when the browser blocked the new tab. */
  const topUpUrl = ref('');
  /** A top-up was started: the balance is read again when the customer comes back. */
  const waitingTopUp = ref(false);
  let read = 0;

  const shown = computed(() => policy.value?.offered === true);
  const short = computed(() => shown.value && chosen.value && policy.value!.shortfallVnd > 0);
  /** Only a chosen guarantee without enough money stops the button; the other choice is always open. */
  const blocksSubmit = computed(() => short.value);
  const topUpAmount = computed(() => (policy.value ? Math.max(policy.value.shortfallVnd, policy.value.minTopUpVnd) : 0));

  async function load(): Promise<boolean> {
    const current = ++read;
    checking.value = true;
    try {
      const next = await bookingGuaranteeApi.policy();
      if (current !== read) return false;
      const previous = policy.value;
      if (chosen.value && !next.offered) {
        notice.value = 'Khoản đảm bảo hiện không áp dụng. Bạn vẫn đặt lịch bình thường, tiền đã nạp vẫn ở trong ví.';
      } else if (chosen.value && previous && (previous.policyVersion !== next.policyVersion || previous.amountVnd !== next.amountVnd)) {
        chosen.value = false;
        notice.value = 'Khoản đảm bảo vừa thay đổi. Vui lòng xem và chọn lại.';
      }
      if (!next.offered) chosen.value = false;
      policy.value = next;
      failed.value = false;
      contactNotice.value = next.invitedContact === true;
      if (next.shortfallVnd <= 0) waitingTopUp.value = false;
      return true;
    } catch {
      if (current === read && !policy.value) failed.value = true;
      return false;
    } finally {
      if (current === read) checking.value = false;
    }
  }

  function choose(value: boolean) {
    chosen.value = value && shown.value;
    notice.value = '';
    topUpError.value = '';
  }

  /** Read the balance again; says so when the money has not arrived yet. */
  async function recheck() {
    if (checking.value) return;
    notice.value = '';
    const ok = await load();
    if (!ok) notice.value = 'Chưa kiểm tra được số dư. Vui lòng thử lại.';
    else if (short.value) notice.value = 'Ví chưa nhận được tiền nạp. Bạn có thể kiểm tra lại sau ít phút.';
  }

  async function topUp() {
    if (topUpBusy.value || !short.value) return;
    topUpBusy.value = true;
    topUpError.value = '';
    topUpUrl.value = '';
    rememberGuaranteeReturn(options.returnPath());
    // Opened now, while the browser still sees the click; the address follows.
    const tab = window.open('', '_blank');
    // The other tab holds its own copy; this one must not keep offering the way back.
    forgetGuaranteeReturn();
    try {
      void options.beforeTopUp?.();
      const url = await customerWalletApi.topUp(topUpAmount.value);
      waitingTopUp.value = true;
      if (tab && !tab.closed) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        topUpUrl.value = url;
      }
    } catch (error) {
      tab?.close();
      topUpError.value = userFacingError(error, 'Chưa mở được cổng VNPay. Vui lòng thử lại.');
    } finally {
      topUpBusy.value = false;
    }
  }

  /** Sent with the booking only when the customer chose it and still sees it. */
  const payload = (): { guaranteeConsent?: { policyVersion: string } } =>
    (shown.value && chosen.value ? { guaranteeConsent: { policyVersion: policy.value!.policyVersion } } : {});

  /** A guarantee refusal: nothing was booked and nothing held. True when this error was handled here. */
  function handleError(error: unknown): boolean {
    const failure = guaranteeError(error);
    if (!failure) return false;
    ++read;
    checking.value = false;
    if (failure.code === 'GUARANTEE_INSUFFICIENT_BALANCE') {
      notice.value = 'Chưa đặt lịch vì ví không đủ tiền đảm bảo. Bạn có thể nạp thêm hoặc đặt không cần đảm bảo.';
      if (policy.value && failure.shortfallVnd) {
        policy.value = { ...policy.value, shortfallVnd: failure.shortfallVnd, availableBalanceVnd: failure.availableVnd ?? policy.value.availableBalanceVnd };
      } else {
        void load();
      }
      return true;
    }
    chosen.value = false;
    if (failure.code === 'GUARANTEE_POLICY_CHANGED') {
      notice.value = 'Chưa đặt lịch vì khoản đảm bảo vừa thay đổi. Vui lòng xem và chọn lại.';
      if (failure.policy) policy.value = failure.policy;
      else void load();
      return true;
    }
    policy.value = null;
    notice.value = 'Khoản đảm bảo hiện không áp dụng. Bạn vẫn đặt lịch bình thường, vui lòng bấm đặt lại.';
    return true;
  }

  function reset() {
    ++read;
    policy.value = null;
    chosen.value = false;
    checking.value = false;
    failed.value = false;
    notice.value = '';
    contactNotice.value = false;
    topUpError.value = '';
    topUpUrl.value = '';
    waitingTopUp.value = false;
  }

  function onReturn() {
    if (waitingTopUp.value && document.visibilityState !== 'hidden' && !checking.value) void load();
  }
  window.addEventListener('focus', onReturn);
  document.addEventListener('visibilitychange', onReturn);
  onBeforeUnmount(() => {
    window.removeEventListener('focus', onReturn);
    document.removeEventListener('visibilitychange', onReturn);
  });

  return { policy, chosen, checking, failed, notice, contactNotice, topUpBusy, topUpError, topUpUrl, topUpAmount, waitingTopUp, shown, short, blocksSubmit, load, choose, recheck, topUp, payload, handleError, reset };
}

export type BookingGuaranteeState = ReturnType<typeof useBookingGuarantee>;
