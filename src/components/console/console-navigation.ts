import type { Component } from 'vue';
import {
  Award,
  Ban,
  Bot,
  CreditCard,
  FolderKanban,
  Gauge,
  LayoutDashboard,
  LifeBuoy,
  ListFilter,
  MapPinned,
  Receipt,
  ScanFace,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Star,
  UserCheck,
  UserSearch,
  Users,
  Wallet,
  WalletCards,
  TicketPercent,
  Wrench,
  Building2,
  CalendarClock,
  ClipboardCheck,
  KeyRound,
  Megaphone,
} from 'lucide-vue-next';

export interface ConsoleNavItem {
  label: string;
  path: string;
  icon: Component;
  /** Shown only when the account has this permission (BUG 261: per-account SM permissions). */
  permission?: string;
}

export interface ConsoleNavGroup {
  group: string;
  items: ConsoleNavItem[];
}

export type ConsoleRole = 'SERVICE_MANAGER' | 'ADMIN';

const item = (label: string, path: string, icon: Component, permission?: string): ConsoleNavItem =>
  permission ? { label, path, icon, permission } : { label, path, icon };

const overview = item('Tổng quan', '/console', LayoutDashboard);
const matchingQueue = item('Hàng đợi điều phối', '/console/matching', ListFilter, 'booking:read_all');
const orders = item('Đơn sửa chữa', '/console/orders', Wrench);
const officeVisits = item('Lịch hẹn trụ sở', '/console/office-visits', CalendarClock);
const identityReview = item('Duyệt danh tính', '/console/technicians', UserCheck);
const technicianDirectory = item('Tra cứu thợ', '/console/directory/technicians', UserSearch, 'user:read_all');
const customerDirectory = item('Tra cứu khách', '/console/directory/customers', Users, 'user:read_all');
const profileReview = item('Duyệt hồ sơ', '/console/admin/profile-reviews', ClipboardCheck);
const skillReview = item('Duyệt kỹ năng', '/console/admin/skill-verifications', Award);
const support = item('Hỗ trợ và khiếu nại', '/console/support', LifeBuoy);
const warranty = item('Bảo hành', '/console/warranty', ShieldCheck);
const checkinFaces = item('Xác nhận khuôn mặt', '/console/checkin-faces', ScanFace);
const payouts = item('Chi hộ và rút tiền', '/console/wallets', Wallet);
const serviceAreas = item('Khu vực phục vụ', '/console/service-areas', MapPinned);

/**
 * Sidebar of the console, one list per role (PO 10/10/2026): grouped by job,
 * every page once, short labels. Pages a role may not open are not listed.
 */
export function consoleNavigation(
  role: ConsoleRole | string | null | undefined,
  permissions?: readonly string[],
): ConsoleNavGroup[] {
  if (role === 'SERVICE_MANAGER') {
    // BUG 261: with the account permissions given, a page whose permission the admin
    // turned off for this account (or for the role) is not listed.
    const allowed = (i: ConsoleNavItem) => !permissions || !i.permission || permissions.includes(i.permission);
    // Handoff 18/12: the two daily ways in (a case to handle, an order code read on the phone) come first.
    const groups: ConsoleNavGroup[] = [
      {
        group: 'Việc hằng ngày',
        items: [
          overview,
          item('Xử lý yêu cầu', support.path, support.icon, 'support:read_all'),
          item('Tìm đơn sửa chữa', orders.path, orders.icon),
        ],
      },
      {
        group: 'Vận hành',
        items: [matchingQueue, checkinFaces, payouts, serviceAreas],
      },
      {
        group: 'Kỹ thuật viên',
        items: [identityReview, profileReview, officeVisits, skillReview],
      },
      {
        group: 'Tra cứu',
        items: [technicianDirectory, customerDirectory],
      },
      {
        group: 'Hỗ trợ',
        items: [
          item(warranty.label, warranty.path, warranty.icon, 'support:read_all'),
          item('Huỷ đơn', '/console/cancellations', Ban),
          item('Điểm uy tín', '/console/reputation', Gauge, 'strike:read_all'),
        ],
      },
    ];
    return groups.map((g) => ({ ...g, items: g.items.filter(allowed) })).filter((g) => g.items.length > 0);
  }
  if (role === 'ADMIN') {
    return [
      {
        group: 'Vận hành',
        items: [overview, orders, support, warranty, item('Trợ lý AI', '/console/admin/ai-quality', Bot)],
      },
      {
        group: 'Kỹ thuật viên',
        items: [
          identityReview,
          profileReview,
          officeVisits,
          item('Trụ sở nhận hồ sơ', '/console/admin/visit-offices', Building2),
          skillReview,
          item('Tra cứu', '/console/admin/technician-directory', UserSearch),
        ],
      },
      {
        group: 'Tài chính',
        items: [
          item('Thanh toán', '/console/admin/payments', CreditCard),
          payouts,
          item('Ưu đãi voucher', '/console/admin/vouchers', TicketPercent),
          item('Ví khách hàng', '/console/admin/customer-wallets', WalletCards),
          item('Công nợ nền tảng', '/console/admin/platform-dues', Receipt),
        ],
      },
      {
        group: 'Danh mục',
        items: [
          item('Dịch vụ', '/console/catalog', FolderKanban),
          serviceAreas,
        ],
      },
      {
        group: 'Hệ thống',
        items: [
          item('Người dùng', '/console/admin/users', Users),
          item('Phân quyền SM', '/console/admin/sm-permissions', KeyRound),
          item('Gửi thông báo', '/console/admin/broadcast', Megaphone),
          item('Đánh giá', '/console/admin/reviews', Star),
          item('Cấu hình', '/console/admin/config', Sliders),
          item('Nhật ký thao tác', '/console/admin/audit-logs', ScrollText),
          item('Giám sát bảo mật', '/console/admin/security', ShieldAlert),
        ],
      },
    ];
  }
  return [];
}

export const consoleRoleLabels: Record<ConsoleRole, string> = {
  SERVICE_MANAGER: 'Quản lý dịch vụ',
  ADMIN: 'Quản trị viên',
};
