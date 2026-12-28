import { computed, ref, watch } from 'vue';
import { inspectionFeeApi } from '../api/inspection-fee.api';
import { inspectionConsentPayload, inspectionFeeError, showsInspectionConsent, type InspectionFeePolicy } from '../utils/inspection-fee';

/**
 * The customer's consent to the inspection fee ("Phí kiểm tra") of one request: one for all its devices, given by the
 * customer only. The server decides and freezes the fee.
 */
export function useInspectionFeeConsent(options: {
  /** A device without a firm price may be charged the fee. */
  needed: () => boolean;
  /**
   * The guarantee is chosen: it replaces the fee, so nothing is asked or sent. Any change of it or of `needed`
   * asks for the consent again; once it is dropped the policy is read again too.
   */
  waived: () => boolean;
}) {
  const policy = ref<InspectionFeePolicy | null>(null);
  const loading = ref(false);
  const failed = ref(false);
  const checked = ref(false);
  /** The server refused the request for a missing or outdated consent: the block stays shown. */
  const serverAsked = ref(false);
  const notice = ref('');
  let read = 0;

  const shown = computed(() => !options.waived() && showsInspectionConsent(policy.value, options.needed(), serverAsked.value));
  /**
   * Submit waits only for a shown fee that is not agreed yet (or, after the server asked,
   * for the policy to be read again). An unknown or unreadable policy never blocks: the
   * request goes without consent and the server answers 422/409 when a fee applies.
   */
  const blocksSubmit = computed(() => shown.value && (!policy.value || !checked.value));

  async function load() {
    const current = ++read;
    loading.value = true;
    failed.value = false;
    try {
      const next = await inspectionFeeApi.policy();
      if (current !== read) return;
      const previous = policy.value;
      if (previous && (previous.policyVersion !== next.policyVersion || previous.enabled !== next.enabled)) checked.value = false;
      policy.value = next;
    } catch {
      if (current === read) failed.value = true;
    } finally {
      if (current === read) loading.value = false;
    }
  }

  function agree(value: boolean) {
    checked.value = value;
    notice.value = '';
  }

  /** 422 consent required / 409 policy changed: nothing was booked; show the current policy again, unticked. */
  function handleError(error: unknown): boolean {
    const fee = inspectionFeeError(error);
    if (!fee || fee.code === 'INSPECTION_FEE_ACK_REQUIRED') return false;
    serverAsked.value = true;
    checked.value = false;
    notice.value = fee.code === 'INSPECTION_FEE_POLICY_CHANGED'
      ? 'Phí kiểm tra vừa thay đổi, vui lòng xem lại và xác nhận.'
      : 'Vui lòng đọc và đồng ý phí kiểm tra trước khi gửi yêu cầu.';
    if (fee.policy) {
      ++read;
      policy.value = fee.policy;
      failed.value = false;
      loading.value = false;
    } else {
      // An older read (e.g. "off") must not hide the block the server just asked for.
      policy.value = null;
      void load();
    }
    return true;
  }

  const payload = () => inspectionConsentPayload(policy.value, shown.value, checked.value);

  /** Another draft, or another version of it: agreed again. The policy already read stays. */
  function reset() {
    checked.value = false;
    serverAsked.value = false;
    notice.value = '';
  }

  watch([options.needed, options.waived], ([, waived], [, wasWaived]) => {
    checked.value = false;
    if (wasWaived && !waived) void load();
  }, { flush: 'sync' });

  return { policy, loading, failed, checked, notice, shown, blocksSubmit, load, agree, handleError, payload, reset };
}

export type InspectionFeeConsentState = ReturnType<typeof useInspectionFeeConsent>;
