import { expect, it } from 'vitest';
import router from '../src/router';

it('/tech/notifications is a technician page inside the technician layout', () => {
  const found = router.resolve('/tech/notifications');
  expect(found.name).toBe('tech-notifications');
  expect(found.matched[0]?.path).toBe('/tech');
  expect(found.meta).toMatchObject({ requiresAuth: true, roles: ['TECHNICIAN'], title: 'Thông báo' });
});
