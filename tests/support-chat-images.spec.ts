import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, ref, type Ref } from 'vue';

// SM-04: photos in the two support threads: progress, retry with the same id, never twice, private bytes.
const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));
const socket = vi.hoisted(() => ({ handlers: [] as Array<Record<string, (...args: unknown[]) => void>> }));
vi.mock('../src/services/chat-socket.service', () => ({
  chatSocketService: { subscribe: (handler: Record<string, (...args: unknown[]) => void>) => { socket.handlers.push(handler); return () => undefined; }, connected: true },
}));

import SupportChatThread from '../src/components/support/SupportChatThread.vue';
import { resetSupportChatSession, useSupportChatThread, type SupportChatThread as Thread } from '../src/composables/useSupportChat';
import { normalizeSupportChatMessage, supportChatApi, supportChatImageProblem } from '../src/api/support-chat.api';

const CASE = '7d0c1d0e-3f4a-4b5c-8d6e-0f1a2b3c4d5e';
const MSG = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const id = (value: string) => `[data-testid="${value}"]`;
const ok = (data: unknown, meta?: unknown) => ({ data: { success: true, data, ...(meta ? { meta } : {}) } });
const httpError = (status: number, code?: string) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: { error: { code } } } });
const channel = (over: Record<string, unknown> = {}) => ({
  caseId: CASE, channel: 'customer', canSend: true, readOnlyReason: null, counterpart: null, unreadCount: 0, lastMessage: null, lastReadAt: null,
  counterpartLastReadAt: null, ...over,
});
const photoMessage = (over: Record<string, unknown> = {}) => ({
  id: MSG, caseId: CASE, channel: 'customer', senderRole: 'customer', senderId: 'c-1', senderName: 'An', mine: true, content: 'Đã gửi ảnh',
  clientMessageId: null, createdAt: '2026-12-27T02:00:00.000Z', attachment: { kind: 'image', mimeType: 'image/jpeg' }, ...over,
});
const jpeg = (name = 'loi.jpg') => new File([new Uint8Array(20)], name, { type: 'image/jpeg' });
const sized = (type: string, size: number) => ({ type, size });

let messages: unknown[];
let state: Record<string, unknown>;
let thread: Thread;
const revoke = vi.fn();

function mountThread(side: 'party' | 'staff' = 'party', extra: { closed?: Ref<boolean>; userId?: Ref<string> } = {}) {
  const Host = defineComponent({
    setup() {
      thread = useSupportChatThread({ caseId: ref(CASE), side, channel: side === 'staff' ? ref('technician' as const) : undefined,
        userId: extra.userId ?? ref('c-1'), closed: extra.closed });
      return () => h(SupportChatThread, { thread, side, placeholder: 'Nhắn FixHome' });
    },
  });
  return mount(Host, { global: { stubs: { Teleport: true } }, attachTo: document.body });
}
async function pick(wrapper: ReturnType<typeof mountThread>, file: File) {
  const input = wrapper.get<HTMLInputElement>(id('support-chat-file'));
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
  await input.trigger('change');
}
const formOf = (call: unknown[]) => call[1] as FormData;

beforeEach(() => {
  apiClientMock.get.mockReset();
  apiClientMock.post.mockReset();
  socket.handlers = [];
  resetSupportChatSession();
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:local-${++n}`);
  URL.revokeObjectURL = revoke.mockReset();
  messages = [];
  state = channel();
  apiClientMock.get.mockImplementation(async (url: string) => {
    if (url.endsWith('/attachment')) return { data: new Blob([new Uint8Array(4)], { type: 'image/jpeg' }) };
    if (url.endsWith('/messages')) return ok(messages, { nextBefore: null });
    return ok(url.includes('/mine/') ? state : [state, { ...state, channel: 'technician' }]);
  });
});
enableAutoUnmount(afterEach);
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

describe('SM-04: sending a photo', () => {
  it('has a named button, accepts photos only, and shows progress until the server has stored it', async () => {
    let finish!: (value: unknown) => void;
    apiClientMock.post.mockImplementation((_url: string, _form: FormData, config: { onUploadProgress: (event: unknown) => void }) => {
      config.onUploadProgress({ loaded: 40, total: 100 });
      return new Promise((resolve) => { finish = resolve; });
    });
    const wrapper = mountThread();
    await flushPromises();
    expect(wrapper.get(id('support-chat-attach')).text()).toBe('Gửi ảnh');
    expect(wrapper.get(id('support-chat-file')).attributes('accept')).toBe('image/jpeg,image/png,image/webp');
    await wrapper.get(id('support-chat-input')).setValue('Đang viết dở');
    await pick(wrapper, jpeg());
    await flushPromises();
    expect(wrapper.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('40');
    expect(wrapper.get(`${id('support-chat-pending')} img`).attributes('src')).toBe('blob:local-1');
    const [url] = apiClientMock.post.mock.calls[0]!;
    expect(url).toBe(`/support/cases/mine/${CASE}/chat/attachments`);
    const clientMessageId = formOf(apiClientMock.post.mock.calls[0]!).get('clientMessageId');
    expect(formOf(apiClientMock.post.mock.calls[0]!).get('file')).toBeInstanceOf(File);
    finish(ok(photoMessage({ clientMessageId }), { duplicate: false }));
    await flushPromises();
    expect(wrapper.find(id('support-chat-pending')).exists()).toBe(false);
    // One message, drawn from the copy this tab already has, without the stand-in text; the draft is untouched.
    expect(wrapper.findAll(id('support-chat-message'))).toHaveLength(1);
    expect(wrapper.get(`${id('support-chat-message')} img`).attributes('src')).toBe('blob:local-1');
    expect(wrapper.text()).not.toContain('Đã gửi ảnh');
    expect(apiClientMock.get.mock.calls.some(([path]) => String(path).endsWith('/attachment'))).toBe(false);
    expect(thread.draft.value).toBe('Đang viết dở');
  });

  it('sends a dropped upload again by itself with the same id, then offers "Gửi lại" with that id', async () => {
    vi.useFakeTimers();
    apiClientMock.post.mockRejectedValue(new Error('Network Error'));
    const wrapper = mountThread();
    await vi.advanceTimersByTimeAsync(0);
    await pick(wrapper, jpeg());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(apiClientMock.post).toHaveBeenCalledTimes(4);
    expect(wrapper.get(id('support-chat-pending')).text()).toContain('Bấm Gửi lại');
    apiClientMock.post.mockImplementation(async (_url: string, form: FormData) => ok(photoMessage({ clientMessageId: form.get('clientMessageId') }), { duplicate: true }));
    await wrapper.get(id('support-chat-retry')).trigger('click');
    await vi.advanceTimersByTimeAsync(0);
    const ids = apiClientMock.post.mock.calls.map((call) => formOf(call).get('clientMessageId'));
    expect(new Set(ids).size).toBe(1);
    expect(wrapper.findAll(id('support-chat-message'))).toHaveLength(1);
    expect(wrapper.find(id('support-chat-pending')).exists()).toBe(false);
  });

  it('shows one photo when the live event arrives before the answer', async () => {
    let finish!: (value: unknown) => void;
    apiClientMock.post.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const wrapper = mountThread();
    await flushPromises();
    await pick(wrapper, jpeg());
    const clientMessageId = formOf(apiClientMock.post.mock.calls[0]!).get('clientMessageId');
    socket.handlers.forEach((handler) => handler.onSupportChatMessage?.({ caseId: CASE, channel: 'customer', message: photoMessage({ clientMessageId }) }));
    await flushPromises();
    finish(ok(photoMessage({ clientMessageId })));
    await flushPromises();
    expect(wrapper.findAll(id('support-chat-message'))).toHaveLength(1);
    expect(wrapper.find(id('support-chat-pending')).exists()).toBe(false);
  });

  it('says what is wrong with a file before sending anything', async () => {
    const wrapper = mountThread();
    await flushPromises();
    await pick(wrapper, new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
    expect(wrapper.get(id('support-chat-image-error')).text()).toBe('Chỉ gửi được ảnh JPG, PNG hoặc WebP, tối đa 10 MB.');
    expect(apiClientMock.post).not.toHaveBeenCalled();
    expect(supportChatImageProblem(sized('image/png', 10 * 1024 * 1024))).toBeNull();
    expect(supportChatImageProblem(sized('image/png', 10 * 1024 * 1024 + 1))).toContain('10 MB');
    expect(supportChatImageProblem(sized('image/heic', 10))).not.toBeNull();
    expect(supportChatImageProblem(sized('image/jpeg', 0))).not.toBeNull();
  });

  it('does not offer to send again a photo the server refused', async () => {
    for (const status of [400, 413]) {
      apiClientMock.post.mockReset().mockRejectedValue(httpError(status));
      const wrapper = mountThread();
      await flushPromises();
      await pick(wrapper, jpeg());
      await flushPromises();
      const bubble = wrapper.get(id('support-chat-pending'));
      expect(bubble.text()).toContain('Chỉ gửi được ảnh JPG, PNG hoặc WebP');
      expect(bubble.find(id('support-chat-retry')).exists()).toBe(false);
      expect(apiClientMock.post).toHaveBeenCalledTimes(1);
      await bubble.findAll('button').at(-1)!.trigger('click');
      expect(wrapper.find(id('support-chat-pending')).exists()).toBe(false);
      expect(revoke).toHaveBeenCalled();
      wrapper.unmount();
    }
  });

  it('a closed case keeps its photos and has no way to send another', async () => {
    messages = [photoMessage()];
    state = channel({ canSend: false, readOnlyReason: 'case_closed' });
    const wrapper = mountThread();
    await flushPromises();
    expect(wrapper.find(`${id('support-chat-message')} img`).exists()).toBe(true);
    expect(wrapper.find(id('support-chat-attach')).exists()).toBe(false);
    expect(wrapper.get(id('support-chat-read-only')).text()).toContain('Yêu cầu đã đóng');
    await thread.sendImage(jpeg());
    expect(apiClientMock.post).not.toHaveBeenCalled();
  });

  it('forgets unsent photos when another account signs in', async () => {
    apiClientMock.post.mockRejectedValue(httpError(400));
    const userId = ref('c-1');
    const wrapper = mountThread('party', { userId });
    await flushPromises();
    await pick(wrapper, jpeg());
    await flushPromises();
    expect(thread.pending.value).toHaveLength(1);
    userId.value = 'c-2';
    await flushPromises();
    expect(thread.pending.value).toHaveLength(0);
    expect(revoke).toHaveBeenCalledWith('blob:local-1');
  });
});

describe('SM-04: reading a photo', () => {
  it('reads each side through its own route and opens the photo large', async () => {
    messages = [photoMessage({ mine: false, channel: 'technician' })];
    const wrapper = mountThread('staff');
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenCalledWith(`/support/cases/${CASE}/chat/technician/messages/${MSG}/attachment`, expect.objectContaining({ responseType: 'blob' }));
    await wrapper.get(id('support-chat-image-open')).trigger('click');
    expect(wrapper.find(id('chat-image-lightbox')).exists()).toBe(true);
    apiClientMock.get.mockClear();
    await supportChatApi.mineImage(CASE, MSG);
    expect(apiClientMock.get.mock.calls[0]![0]).toBe(`/support/cases/mine/${CASE}/chat/messages/${MSG}/attachment`);
  });

  it('offers to load again after a network failure, and says so when the photo may not be seen', async () => {
    messages = [photoMessage()];
    const base = apiClientMock.get.getMockImplementation()!;
    let failure: unknown = new Error('Network Error');
    apiClientMock.get.mockImplementation(async (url: string) => {
      if (url.endsWith('/attachment') && failure) throw failure;
      return base(url);
    });
    const wrapper = mountThread();
    await flushPromises();
    expect(wrapper.get(id('support-chat-image')).text()).toContain('Chưa tải được ảnh');
    failure = httpError(404);
    await wrapper.get(id('support-chat-image-reload')).trigger('click');
    await flushPromises();
    expect(wrapper.get(id('support-chat-image')).text()).toBe('Ảnh này không xem được.');
  });

  it('refuses bytes that are not a photo, and reads a text message as before', async () => {
    apiClientMock.get.mockResolvedValueOnce({ data: new Blob(['<html>'], { type: 'text/html' }) });
    await expect(supportChatApi.mineImage(CASE, MSG)).rejects.toThrow();
    expect(normalizeSupportChatMessage(photoMessage({ attachment: null }))).not.toHaveProperty('attachment');
    expect(normalizeSupportChatMessage(photoMessage({ attachment: { kind: 'video', mimeType: 'video/mp4' } }))).not.toHaveProperty('attachment');
  });

  it('a photo that takes its height does not lose the newest message; moving up does', async () => {
    messages = [photoMessage()];
    const wrapper = mountThread();
    await flushPromises();
    const log = wrapper.get(id('support-chat-log')).element as HTMLElement;
    let height = 500;
    Object.defineProperty(log, 'scrollHeight', { get: () => height, configurable: true });
    Object.defineProperty(log, 'clientHeight', { get: () => 100, configurable: true });
    log.scrollTop = 400;
    await wrapper.get(id('support-chat-log')).trigger('scroll');
    expect(thread.viewAtLatest.value).toBe(true);
    // The photo is painted before the scroll event of the first jump arrives.
    height = 800;
    await wrapper.get(id('support-chat-log')).trigger('scroll');
    expect(thread.viewAtLatest.value).toBe(true);
    await wrapper.get(`${id('support-chat-image-open')} img`).trigger('load');
    expect(log.scrollTop).toBe(800);
    log.scrollTop = 100;
    await wrapper.get(id('support-chat-log')).trigger('scroll');
    expect(thread.viewAtLatest.value).toBe(false);
  });

  it('a refused photo brings its error and buttons into view', async () => {
    let refuse!: (reason: unknown) => void;
    apiClientMock.post.mockImplementation(() => new Promise((_resolve, reject) => { refuse = reject; }));
    messages = [photoMessage()];
    const wrapper = mountThread();
    await flushPromises();
    await pick(wrapper, jpeg());
    await flushPromises();
    const log = wrapper.get(id('support-chat-log')).element as HTMLElement;
    Object.defineProperty(log, 'scrollHeight', { get: () => 900, configurable: true });
    refuse(httpError(422));
    await flushPromises();
    expect(wrapper.get(id('support-chat-pending')).find('[role="alert"]').exists()).toBe(true);
    expect(log.scrollTop).toBe(900);
  });

  it('keeps the capitals of a name when nobody has written yet', async () => {
    const Host = defineComponent({ props: { label: String }, setup(props) {
      const staff = useSupportChatThread({ caseId: ref(CASE), side: 'staff', channel: ref('customer' as const), userId: ref('sm-1') });
      return () => h(SupportChatThread, { thread: staff, side: 'staff', placeholder: 'x', counterpartLabel: props.label });
    } });
    const wrapper = mount(Host, { props: { label: 'Nguyễn An' }, global: { stubs: { Teleport: true } } });
    await flushPromises();
    expect(wrapper.get(id('support-chat-empty')).text()).toBe('Chưa có tin nhắn với Nguyễn An.');
    await wrapper.setProps({ label: 'Khách hàng' });
    expect(wrapper.get(id('support-chat-empty')).text()).toBe('Chưa có tin nhắn với khách hàng.');
  });
});
