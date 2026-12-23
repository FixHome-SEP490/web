import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

// F02: the drawer shows only the selected dossier's documents; a switch drops the old pictures and late answers;
// the preview title is the same name as the document's card.
const { getDocumentAccess } = vi.hoisted(() => ({ getDocumentAccess: vi.fn() }));
vi.mock('../src/api/admin-skill-verifications.api', () => ({ adminSkillVerificationsApi: { getDocumentAccess } }));
import SkillVerificationDrawer from '../src/components/console/SkillVerificationDrawer.vue';

const doc = (id: string, extra: Record<string, unknown> = {}) => ({ id, documentType: 'certificate', fileName: `${id}.png`, fileSize: 10, mimeType: 'image/png', issuedById: null, ...extra });
const verification = (id: string, documents: ReturnType<typeof doc>[]) => ({
  id, technicianSkillId: `ts-${id}`, serviceName: `Kỹ năng ${id}`, status: 'PENDING', submittedAt: '2026-12-20T00:00:00Z',
  reviewedAt: null, rejectionReason: null, attemptNumber: 1, previousRejectionReason: null, documents, technician: { fullName: `Thợ ${id}`, email: `${id}@example.test` },
});
const images = (w: ReturnType<typeof mount>) => w.findAll('img').map((img) => img.attributes('src'));

describe('F02 · skill verification drawer', () => {
  beforeEach(() => { setActivePinia(createPinia()); getDocumentAccess.mockReset(); });

  it('the full read of the same dossier loads the documents the row summary did not carry', async () => {
    getDocumentAccess.mockImplementation((_v: string, d: string) => Promise.resolve({ signedUrl: `https://files.example.test/${d}` }));
    const w = mount(SkillVerificationDrawer, { props: { open: true, verification: verification('A', []) as never } });
    await flushPromises();
    expect(getDocumentAccess).not.toHaveBeenCalled();
    await w.setProps({ verification: verification('A', [doc('a1')]) as never });
    await flushPromises();
    expect(images(w)).toContain('https://files.example.test/a1');
  });

  it('switching dossier clears the old pictures at once and never stores a late answer for it', async () => {
    const pending: Record<string, (value: unknown) => void> = {};
    getDocumentAccess.mockImplementation((_v: string, d: string) => new Promise((resolve) => { pending[d] = resolve; }));
    const w = mount(SkillVerificationDrawer, { props: { open: true, verification: verification('A', [doc('a1')]) as never } });
    await flushPromises();
    await w.setProps({ verification: verification('B', [doc('b1')]) as never });
    pending.b1({ signedUrl: 'https://files.example.test/b1' });
    pending.a1({ signedUrl: 'https://files.example.test/a1' });
    await flushPromises();
    expect(images(w)).toEqual(['https://files.example.test/b1']);
    expect(w.text()).toContain('Kỹ năng B');
  });

  it('the preview title is the name on the card', async () => {
    getDocumentAccess.mockResolvedValue({ signedUrl: 'https://files.example.test/x' });
    const w = mount(SkillVerificationDrawer, { props: { open: true, verification: verification('A', [doc('a1', { issuedById: 'sm-1' })]) as never } });
    await flushPromises();
    await w.get('button[title^="Nhấn để xem"]').trigger('click');
    expect(w.emitted('preview')?.[0]).toEqual(['Chứng chỉ FixHome cấp', 'a1']);
  });
});

// F02 page: a preview of one document never shows another document's answer.
describe('F02 · skill verification preview', () => {
  it('a late answer for the previous document is dropped', async () => {
    vi.resetModules();
    const api = {
      list: vi.fn().mockResolvedValue({ data: [verification('A', [doc('a1'), doc('a2')])], meta: { total: 1, page: 1, limit: 10, totalPages: 1 } }),
      get: vi.fn().mockRejectedValue(new Error('x')),
      getDocumentAccess: vi.fn(),
      approve: vi.fn(),
      reject: vi.fn(),
    };
    vi.doMock('../src/api/admin-skill-verifications.api', () => ({ adminSkillVerificationsApi: api }));
    const Page = (await import('../src/pages/console/admin/AdminSkillVerificationsPage.vue')).default;
    setActivePinia(createPinia());
    const pending: Record<string, (value: unknown) => void> = {};
    api.getDocumentAccess.mockImplementation((_v: string, d: string) => new Promise((resolve) => { pending[d] = resolve; }));
    const w = mount(Page, { global: { stubs: { Teleport: true, SkillVerificationDrawer: true } } });
    await flushPromises();
    await w.get('button[title="a1.png"]').trigger('click');
    await w.findAll('button').find((b) => b.text() === 'Tài liệu 2')!.trigger('click');
    pending.a2({ signedUrl: 'https://files.example.test/a2' });
    pending.a1({ signedUrl: 'https://files.example.test/a1' });
    await flushPromises();
    expect(w.get('#doc-preview-title').text()).toBe('a2.png');
    const shown = w.findAll('img, iframe, video').map((el) => el.attributes('src'));
    expect(shown).toContain('https://files.example.test/a2');
    expect(shown).not.toContain('https://files.example.test/a1');
    vi.doUnmock('../src/api/admin-skill-verifications.api');
  });
});
