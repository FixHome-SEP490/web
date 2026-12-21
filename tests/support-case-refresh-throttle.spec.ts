import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import { mount } from '@vue/test-utils';

// V3 A03 (S03): the queue listens to support-case:updated (also sent for the first message on an unclaimed case and
// for every read mark), so with polling on, reads stay at least 5 s apart; the 30 s poll remains the fallback.
const socket = vi.hoisted(() => ({ handlers: [] as Array<Record<string, (...args: unknown[]) => void>> }));
vi.mock('../src/services/chat-socket.service', () => ({
  chatSocketService: {
    subscribe: (handler: Record<string, (...args: unknown[]) => void>) => { socket.handlers.push(handler); return () => undefined; },
  },
}));
import { useSupportCaseRefresh } from '../src/composables/useSupportCaseRefresh';

const updated = (caseId: string) => socket.handlers.forEach(handler => handler.onSupportCaseUpdated?.({ caseId, version: 1, at: '2026-12-21T08:00:00.000Z' }));

describe('useSupportCaseRefresh with polling', () => {
  afterEach(() => { vi.useRealTimers(); socket.handlers = []; });

  it('turns a burst of case events into throttled reads and keeps the periodic fallback', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const refresh = vi.fn().mockResolvedValue(undefined);
    const wrapper = mount(defineComponent({
      setup() {
        useSupportCaseRefresh({ scope: ref('sm-1'), enabled: ref(true), accepts: () => true, refresh, pollMs: 30_000 });
        return () => h('div');
      },
    }));

    updated('case-1');
    await vi.advanceTimersByTimeAsync(200);
    expect(refresh).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 10; i += 1) updated(`case-${i}`);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(refresh).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    wrapper.unmount();
  });
});
