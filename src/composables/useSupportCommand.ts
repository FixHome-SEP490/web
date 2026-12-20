import { ref } from 'vue';
import { supportCommandFailure, type SupportCommandFailure } from '../api/support-cases.api';

export type SupportCommandResult<T> =
  | { ok: true; value: T }
  | { ok: false; failure: SupportCommandFailure | 'blocked' | 'busy' };

/**
 * One phase 2 command (contract SM-R2 giai đoạn 2 §0). The commandId belongs to one intent: the same form content keeps
 * it, so a send that got no answer can be sent again safely and the server answers with the first receipt.
 * - Changed content is a new intent and gets a new id.
 * - SUPPORT_COMMAND_REUSED: no new id by itself; the person must change the form before sending again.
 * - A changed case, lost ownership or an unavailable action: nothing was written; the next press is a new command.
 * Nothing is ever sent again without the person pressing the button.
 */
export function useSupportCommand(newId: () => string = () => crypto.randomUUID()) {
  const busy = ref(false);
  /** The content the server refused as a reused id; sending it again is blocked until it changes. */
  const blockedFingerprint = ref<string | null>(null);
  let current: { id: string; fingerprint: string } | null = null;

  function idFor(fingerprint: string): string | null {
    if (blockedFingerprint.value === fingerprint) return null;
    blockedFingerprint.value = null;
    if (!current || current.fingerprint !== fingerprint) current = { id: newId(), fingerprint };
    return current.id;
  }

  async function run<T>(fingerprint: string, send: (commandId: string) => Promise<T>): Promise<SupportCommandResult<T>> {
    if (busy.value) return { ok: false, failure: 'busy' };
    const commandId = idFor(fingerprint);
    if (!commandId) return { ok: false, failure: 'blocked' };
    busy.value = true;
    try {
      const value = await send(commandId);
      current = null;
      return { ok: true, value };
    } catch (error) {
      const failure = supportCommandFailure(error);
      if (failure === 'command_reused') {
        blockedFingerprint.value = fingerprint;
        current = null;
      } else if (failure !== 'retryable') {
        current = null;
      }
      return { ok: false, failure };
    } finally {
      busy.value = false;
    }
  }

  /** The screen moved to another case or account: forget the pending intent. */
  function reset() {
    current = null;
    blockedFingerprint.value = null;
  }

  return { busy, blockedFingerprint, run, reset, idFor };
}
