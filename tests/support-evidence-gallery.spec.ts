import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const apiClientMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api/client')>()),
  default: apiClientMock,
}));

import SupportEvidenceGallery from '../src/components/support/SupportEvidenceGallery.vue';

const CASE = '11111111-1111-4111-8111-111111111111';
const OTHER_CASE = '22222222-2222-4222-8222-222222222222';
const EVIDENCE = '33333333-3333-4333-8333-333333333333';
const envelope = (data: unknown) => ({ data: { success: true, statusCode: 200, message: 'OK', data } });
const link = (url: string, caseId = CASE) => envelope({ caseId, evidenceId: EVIDENCE, mimeType: 'image/jpeg', url, expiresInSeconds: 300 });

// jsdom loads no images: a link containing "expired" fails to load, any other loads.
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(value: string) {
    queueMicrotask(() => (value.includes('expired') ? this.onerror?.() : this.onload?.()));
  }
}

describe('SupportEvidenceGallery (A07)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('Image', FakeImage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  const mountGallery = (refs: string[] = [EVIDENCE], caseId = CASE) =>
    mount(SupportEvidenceGallery, { props: { caseId, refs }, attachTo: document.body });

  it('200: opens the image in the viewer through the case reader, never as text or a new tab', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    apiClientMock.get.mockResolvedValueOnce(link('https://storage.test/signed/a.jpg'));
    const wrapper = mountGallery();
    expect(wrapper.text()).not.toContain(EVIDENCE);
    await wrapper.get('[data-testid="support-evidence-view"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenCalledWith(`/support/cases/${CASE}/evidence/${EVIDENCE}`);
    expect(document.body.querySelector('img[src="https://storage.test/signed/a.jpg"]')).not.toBeNull();
    expect(open).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('appeal photos show on the page and open in the viewer; a broken one falls back to its link', async () => {
    const good = 'https://storage.test/appeal/a.jpg';
    const bad = 'https://storage.test/appeal/b.jpg';
    const wrapper = mount(SupportEvidenceGallery, { props: { caseId: CASE, refs: [good, bad, 'http://insecure.test/c.jpg'], linkImages: true }, attachTo: document.body });
    expect(wrapper.findAll('[data-testid="support-evidence-image"] img').map((i) => i.attributes('src'))).toEqual([good, bad]);
    await wrapper.findAll('[data-testid="support-evidence-image"] img')[1].trigger('error');
    expect(wrapper.findAll('[data-testid="support-evidence-image"]')).toHaveLength(1);
    expect(wrapper.get(`a[href="${bad}"]`).text()).toContain('Bằng chứng 2');
    await wrapper.get('[data-testid="support-evidence-image"]').trigger('click');
    expect(document.body.querySelectorAll(`img[src="${good}"]`).length).toBe(2);
    expect(apiClientMock.get).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('404: says there is no viewable image, without a retry', async () => {
    apiClientMock.get.mockRejectedValueOnce({ response: { status: 404 } });
    const wrapper = mountGallery();
    await wrapper.get('[data-testid="support-evidence-view"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="support-evidence-missing"]').text()).toContain('Không có ảnh xem được');
    expect(wrapper.find('[data-testid="support-evidence-retry"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('503: shows "Chưa xem được ảnh" with "Thử lại", and the retry asks the server again', async () => {
    apiClientMock.get.mockRejectedValueOnce({ response: { status: 503 } });
    const wrapper = mountGallery();
    await wrapper.get('[data-testid="support-evidence-view"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="support-evidence-failed"]').text()).toContain('Chưa xem được ảnh');
    apiClientMock.get.mockResolvedValueOnce(link('https://storage.test/signed/b.jpg'));
    await wrapper.get('[data-testid="support-evidence-retry"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenCalledTimes(2);
    expect(document.body.querySelector('img[src="https://storage.test/signed/b.jpg"]')).not.toBeNull();
    wrapper.unmount();
  });

  it('an expired link that fails to load is asked for again once', async () => {
    apiClientMock.get
      .mockResolvedValueOnce(link('https://storage.test/signed/expired.jpg'))
      .mockResolvedValueOnce(link('https://storage.test/signed/fresh.jpg'));
    const wrapper = mountGallery();
    await wrapper.get('[data-testid="support-evidence-view"]').trigger('click');
    await flushPromises();
    expect(apiClientMock.get).toHaveBeenCalledTimes(2);
    expect(document.body.querySelector('img[src="https://storage.test/signed/fresh.jpg"]')).not.toBeNull();
    expect(document.body.querySelector('img[src*="expired"]')).toBeNull();
    wrapper.unmount();
  });

  it('403 hides every view button; another case drops the open image and its states', async () => {
    apiClientMock.get.mockRejectedValueOnce({ response: { status: 403 } });
    const wrapper = mountGallery();
    await wrapper.get('[data-testid="support-evidence-view"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="support-evidence-view"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Tài khoản này không xem được ảnh');

    let finish: (value: unknown) => void = () => undefined;
    await wrapper.setProps({ caseId: OTHER_CASE });
    apiClientMock.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await wrapper.get('[data-testid="support-evidence-view"]').trigger('click');
    await wrapper.setProps({ caseId: CASE });
    finish(link('https://storage.test/signed/old.jpg', OTHER_CASE));
    await flushPromises();
    expect(document.body.querySelector('img[src*="old.jpg"]')).toBeNull();
    expect(wrapper.find('[data-testid="support-evidence-view"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('keeps an old https link opening as before', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const wrapper = mountGallery(['https://example.test/evidence.jpg']);
    await wrapper.get('a').trigger('click');
    expect(open).toHaveBeenCalledWith('https://example.test/evidence.jpg', '_blank', 'noopener,noreferrer');
    expect(apiClientMock.get).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
