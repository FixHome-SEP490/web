import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getServiceArtworkUrl } from '../src/utils/service-presentation';

const art = (code: string) => getServiceArtworkUrl({ code }).replace('/images/services/', '');

// Service names are the ones of the backend catalog; the pictures match the mobile app.
const EXPECTED: ReadonlyArray<[code: string, name: string, file: string]> = [
  ['WM-01', 'Sửa máy giặt', 'svc-sua-may-giat.png'],
  ['WM-02', 'Vệ sinh máy giặt', 'svc-ve-sinh-may-giat-cua-ngang-le9.png'],
  ['WM-03', 'Lắp đặt máy giặt', 'svc-sua-may-giat.png'],
  ['WM-04', 'Sửa máy sấy', 'svc-ve-sinh-may-say.png'],
  ['WM-05', 'Vệ sinh máy sấy', 'svc-ve-sinh-may-say.png'],
  ['KT-01', 'Sửa bếp từ', 'svc-sua-bep-tu.png'],
  ['KT-02', 'Vệ sinh máy hút mùi', 'svc-sua-may-hut-mui.png'],
  ['KT-03', 'Sửa máy hút mùi', 'svc-sua-may-hut-mui.png'],
  ['SA-01', 'Sửa thiết bị vệ sinh', 'svc-thay-thiet-bi-ve-sinh.png'],
  ['SA-02', 'Lắp hoặc thay thiết bị vệ sinh', 'svc-thay-thiet-bi-ve-sinh.png'],
  ['SA-03', 'Thông tắc bồn cầu, chậu, thoát sàn', 'svc-thay-siphon-lavabo.png'],
  ['LK-01', 'Mở khóa khẩn cấp', 'svc-mo-khoa-khan-cap.png'],
  ['LK-02', 'Khóa thông minh', 'svc-sua-khoa-thong-minh.png'],
  ['LK-03', 'Khóa thông minh', 'svc-sua-khoa-thong-minh.png'],
];

describe('service artwork', () => {
  it.each(EXPECTED)('shows the right appliance for %s (%s)', (code, _name, file) => {
    expect(art(code)).toBe(file);
    expect(existsSync(`public/images/services/${file}`)).toBe(true);
  });

  it.each([
    ['Sửa máy sấy', 'svc-ve-sinh-may-say.png'],
    ['Vệ sinh máy sấy', 'svc-ve-sinh-may-say.png'],
    ['Sửa máy giặt', 'svc-sua-may-giat.png'],
    ['Vệ sinh máy giặt', 'svc-ve-sinh-may-giat-cua-ngang-le9.png'],
    ['Vệ sinh máy giặt cửa trên', 'svc-ve-sinh-may-giat-cua-tren-le9.png'],
  ])('reads the appliance from the name "%s", not from the shared category name', (name, file) => {
    expect(getServiceArtworkUrl({ name })).toBe(`/images/services/${file}`);
    expect(getServiceArtworkUrl({ name, categoryName: 'Máy giặt, máy sấy' })).toBe(`/images/services/${file}`);
  });

  it('shows the drain picture for unclogging when only the name is known', () => {
    expect(getServiceArtworkUrl({ name: 'Thông tắc bồn cầu/chậu/thoát sàn' })).toBe('/images/services/svc-thay-siphon-lavabo.png');
  });
});
