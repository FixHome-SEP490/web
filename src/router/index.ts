// src/router/index.ts
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { authGuard } from './guards';

const AUTH_SESSION_INVALIDATED_EVENT = 'fixhome:auth-session-invalidated';

const routes: RouteRecordRaw[] = [
  // ---- 1. Public Routes (PublicLayout) ----
  {
    path: '/',
    component: () => import('../layouts/PublicLayout.vue'),
    children: [
      {
        path: '',
        name: 'landing',
        component: () => import('../pages/public/LandingPage.vue'),
        meta: { title: 'Trang chủ' },
      },
      {
        path: 'services',
        name: 'services',
        component: () => import('../pages/public/ServicesPage.vue'),
        meta: { title: 'Bảng giá dịch vụ' },
      },
      {
        path: 'services/:slug',
        name: 'service-detail',
        component: () => import('../pages/public/ServiceDetailPage.vue'),
        meta: { title: 'Chi tiết dịch vụ' },
      },
      {
        path: 'how-it-works',
        name: 'how-it-works',
        component: () => import('../pages/public/HowItWorksPage.vue'),
        meta: { title: 'Quy trình hoạt động' },
      },
      {
        path: 'for-technicians',
        name: 'for-technicians',
        component: () => import('../pages/public/ForTechniciansPage.vue'),
        meta: { title: 'Dành cho Thợ' },
      },
      {
        path: 'pricing-policy',
        name: 'pricing-policy',
        component: () => import('../pages/public/PricingPolicyPage.vue'),
        meta: { title: 'Chính sách giá minh bạch' },
      },
      {
        path: 'track',
        name: 'track',
        component: () => import('../pages/public/TrackOrderPage.vue'),
        meta: { title: 'Tra cứu tiến độ đơn' },
      },
      {
        path: 'vnpay-return',
        name: 'vnpay-return',
        component: () => import('../pages/public/VnpayReturnPage.vue'),
        meta: { title: 'Kết quả thanh toán VNPay' },
      },
    ],
  },

  // ---- 2. Auth Routes (AuthLayout) ----
  {
    path: '/',
    component: () => import('../layouts/AuthLayout.vue'),
    children: [
      {
        path: 'login',
        name: 'login',
        component: () => import('../pages/auth/LoginPage.vue'),
        meta: { guestOnly: true, title: 'Đăng nhập' },
      },
      {
        path: 'register',
        name: 'register',
        component: () => import('../pages/auth/RegisterPage.vue'),
        meta: { guestOnly: true, title: 'Đăng ký tài khoản' },
      },
      {
        path: 'verify-otp',
        name: 'verify-otp',
        component: () => import('../pages/auth/VerifyOtpPage.vue'),
        meta: { guestOnly: true, title: 'Xác thực tài khoản' },
      },
      {
        path: 'forgot-password',
        name: 'forgot-password',
        component: () => import('../pages/auth/ForgotPasswordPage.vue'),
        meta: { guestOnly: true, title: 'Quên mật khẩu' },
      },
    ],
  },

  // ---- 3. Customer Routes (CustomerLayout) ----
  {
    path: '/app',
    component: () => import('../layouts/CustomerLayout.vue'),
    meta: { requiresAuth: true, roles: ['CUSTOMER'] },
    children: [
      {
        path: '',
        name: 'customer-dashboard',
        component: () => import('../pages/customer/CustomerDashboard.vue'),
        meta: { title: 'Tổng quan khách hàng' },
      },
      {
        path: 'bookings/new',
        name: 'new-booking',
        component: () => import('../pages/customer/NewBookingWizardPage.vue'),
        // Booking a service the customer chose: no AI anywhere on this form.
        meta: { title: 'Đặt lịch sửa chữa', hidesAssistant: true, actionBar: true },
      },
      {
        // Booking through the assistant: describe, let the AI diagnose and
        // choose the service, then book. Same page, the AI form of it.
        path: 'bookings/ai',
        name: 'ai-booking',
        component: () => import('../pages/customer/NewBookingWizardPage.vue'),
        meta: { title: 'Đặt thợ nhờ AI phân tích', bookingFlow: 'ai', hidesAssistant: true, actionBar: true },
      },
      {
        path: 'bookings/:id/candidates',
        name: 'booking-candidates',
        component: () => import('../pages/customer/BookingCandidatesPage.vue'),
        meta: { title: 'Chọn kỹ thuật viên', actionBar: true },
      },
      {
        // Several devices in one visit (PO 21/10/2026).
        path: 'visits/:id',
        name: 'customer-visit',
        component: () => import('../pages/customer/CustomerVisitPage.vue'),
        meta: { title: 'Lượt sửa nhiều thiết bị' },
      },
      {
        path: 'visits/:id/candidates',
        name: 'visit-candidates',
        component: () => import('../pages/customer/BookingCandidatesPage.vue'),
        meta: { title: 'Chọn kỹ thuật viên', actionBar: true, visit: true },
      },
      {
        path: 'bookings/:id',
        name: 'booking-detail',
        component: () => import('../pages/customer/BookingDetailPage.vue'),
        meta: { title: 'Chi tiết đơn đặt lịch' },
      },
      {
        path: 'orders',
        name: 'customer-orders',
        component: () => import('../pages/customer/CustomerOrdersPage.vue'),
        meta: { title: 'Đơn của tôi' },
      },
      {
        path: 'orders/:id',
        name: 'customer-order-detail',
        component: () => import('../pages/customer/CustomerOrderDetailPage.vue'),
        meta: { title: 'Chi tiết tiến độ đơn' },
      },
      {
        path: 'vouchers',
        name: 'customer-vouchers',
        component: () => import('../pages/customer/CustomerVouchersPage.vue'),
        meta: { title: 'Ví ưu đãi', roles: ['CUSTOMER'] },
      },
      {
        path: 'wallet',
        name: 'customer-wallet',
        component: () => import('../pages/customer/CustomerWalletPage.vue'),
        meta: { title: 'Ví của tôi' },
      },
      {
        // Once, before the first withdrawal (PO 14/10/2026).
        path: 'kyc',
        name: 'customer-kyc',
        component: () => import('../pages/customer/CustomerKycPage.vue'),
        meta: { title: 'Xác minh danh tính' },
      },
      {
        path: 'warranties',
        name: 'customer-warranties',
        component: () => import('../pages/customer/CustomerWarrantiesPage.vue'),
        meta: { title: 'Bảo hành điện tử' },
      },
      {
        path: 'warranties/:claimId',
        name: 'customer-warranty-detail',
        component: () => import('../pages/customer/CustomerWarrantyDetailPage.vue'),
        meta: { title: 'Chi tiết bảo hành' },
      },
      {
        path: 'history',
        name: 'customer-history',
        component: () => import('../pages/customer/CustomerHistoryPage.vue'),
        meta: { title: 'Nhật ký thiết bị gia đình' },
      },
      {
        path: 'profile',
        name: 'customer-profile',
        component: () => import('../pages/customer/CustomerProfilePage.vue'),
        meta: { title: 'Hồ sơ & Sổ địa chỉ' },
      },
      {
        path: 'addresses',
        redirect: '/app/profile',
      },
      {
        path: 'messages',
        name: 'customer-messages',
        component: () => import('../pages/chat/MessagesPage.vue'),
        meta: { title: 'Tin nhắn trao đổi' },
      },
      {
        path: 'notifications',
        name: 'customer-notifications',
        component: () => import('../pages/customer/CustomerNotificationsPage.vue'),
        meta: { title: 'Thông báo của tôi' },
      },
    ],
  },

  // ---- 3.5. Technician Onboarding Route ----
  {
    path: '/tech/onboarding',
    name: 'technician-onboarding',
    component: () => import('../pages/technician/TechnicianOnboardingPage.vue'),
    meta: { requiresAuth: true, roles: ['TECHNICIAN'], title: 'Đăng ký kỹ thuật viên' },
  },

  {
    path: '/tech/office-visit',
    name: 'technician-office-visit',
    component: () => import('../pages/technician/TechnicianOfficeVisitPage.vue'),
    meta: { requiresAuth: true, roles: ['TECHNICIAN'], title: 'Lịch lên trụ sở' },
  },

  // ---- 4. Technician Routes (TechnicianLayout) ----
  {
    path: '/tech',
    component: () => import('../layouts/TechnicianLayout.vue'),
    meta: { requiresAuth: true, roles: ['TECHNICIAN'] },
    children: [
      {
        path: '',
        name: 'technician-dashboard',
        component: () => import('../pages/technician/TechnicianDashboard.vue'),
        meta: { title: 'Tổng quan' },
      },
      {
        path: 'messages',
        name: 'tech-messages',
        component: () => import('../pages/chat/MessagesPage.vue'),
        meta: { title: 'Tin nhắn' },
      },
      {
        // Every notice of the technician, by page (the bell shows the newest 25).
        path: 'notifications',
        name: 'tech-notifications',
        component: () => import('../pages/customer/CustomerNotificationsPage.vue'),
        meta: { title: 'Thông báo' },
      },
      {
        path: 'invitations',
        name: 'tech-invitations',
        component: () => import('../pages/technician/TechnicianInvitationsPage.vue'),
        meta: { title: 'Lời mời nhận việc' },
      },
      {
        path: 'jobs',
        name: 'tech-jobs',
        component: () => import('../pages/technician/TechnicianJobsPage.vue'),
        meta: { title: 'Công việc' },
      },
      {
        path: 'jobs/:id',
        name: 'tech-job-detail',
        component: () => import('../pages/technician/TechnicianJobDetailPage.vue'),
        meta: { title: 'Chi tiết công việc', actionBar: true },
      },
      {
        path: 'warranty',
        name: 'tech-warranty',
        component: () => import('../pages/technician/TechnicianWarrantyPage.vue'),
        meta: { title: 'Bảo hành' },
      },
      {
        path: 'warranty/:id',
        name: 'tech-warranty-detail',
        component: () => import('../pages/technician/TechnicianWarrantyDetailPage.vue'),
        meta: { title: 'Chi tiết bảo hành' },
      },
      {
        path: 'earnings',
        name: 'tech-earnings',
        component: () => import('../pages/technician/TechnicianEarningsPage.vue'),
        meta: { title: 'Thu nhập' },
      },
      {
        path: 'wallet',
        name: 'tech-wallet',
        component: () => import('../pages/technician/TechnicianWalletPage.vue'),
        meta: { title: 'Ví của tôi' },
      },
      {
        path: 'profile',
        name: 'technician-profile',
        component: () => import('../pages/technician/TechnicianProfilePage.vue'),
        meta: { title: 'Hồ sơ kỹ thuật viên' },
      },
      {
        path: 'kyc',
        name: 'tech-kyc',
        component: () => import('../pages/technician/TechnicianKycPage.vue'),
        meta: { title: 'Xác minh danh tính' },
      },
      {
        // L06: stop cooperating, receipts and the return request (route approved 23/12/2026).
        path: 'cooperation',
        name: 'tech-cooperation',
        component: () => import('../pages/technician/TechnicianCooperationPage.vue'),
        meta: { title: 'Hợp tác với FixHome' },
      },
    ],
  },

  // ---- 5. Console Routes (ConsoleLayout) ----
  {
    path: '/console',
    component: () => import('../layouts/ConsoleLayout.vue'),
    meta: { requiresAuth: true, roles: ['SERVICE_MANAGER', 'ADMIN'] },
    children: [
      {
        path: '',
        name: 'console-dashboard',
        // V4 W1: SM lands on "Việc cần làm" (?tab=work|overview); Admin keeps the overview dashboard.
        component: () => import('../pages/console/ConsoleHomePage.vue'),
        meta: { title: 'Trang chủ', roles: ['SERVICE_MANAGER', 'ADMIN'] },
      },
      {
        path: 'orders',
        name: 'console-orders',
        component: () => import('../pages/console/ConsoleOrdersPage.vue'),
        meta: { title: 'Đơn sửa chữa', roles: ['SERVICE_MANAGER', 'ADMIN'] },
      },
      {
        // R4-41: read-only matching queue, unit detail and candidate diagnostics.
        path: 'matching',
        name: 'console-matching',
        component: () => import('../pages/console/ConsoleMatchingQueuePage.vue'),
        meta: { title: 'Hàng đợi điều phối', roles: ['SERVICE_MANAGER', 'ADMIN'], permission: 'booking:read_all' },
      },
      {
        path: 'orders/:id',
        name: 'console-order-detail',
        component: () => import('../pages/console/ConsoleOrderDetailPage.vue'),
        meta: { title: 'Chi tiết đơn sửa chữa', roles: ['SERVICE_MANAGER', 'ADMIN'] },
      },
      {
        path: 'wallets',
        name: 'console-wallets',
        component: () => import('../pages/console/ConsoleWalletsPage.vue'),
        meta: { title: 'Chi hộ và rút tiền', roles: ['SERVICE_MANAGER', 'ADMIN'] },
      },
      {
        path: 'technicians',
        name: 'console-technicians',
        component: () => import('../pages/console/ConsoleTechniciansPage.vue'),
        // KYC decisions are the Service Manager's (PO 25/11/2026): technicians, and customers before
        // their first withdrawal (PO 14/10/2026). Admin opens the page to read only.
        meta: { title: 'Duyệt xác minh danh tính', roles: ['SERVICE_MANAGER', 'ADMIN'] },
      },
      {
        // R3: read-only operational directories for the Service Manager. The server masks
        // contact details and omits identity documents, addresses, wallets and totals.
        path: 'directory/technicians',
        name: 'console-directory-technicians',
        component: () => import('../pages/console/SmTechnicianDirectoryPage.vue'),
        meta: { title: 'Tra cứu thợ', roles: ['SERVICE_MANAGER', 'ADMIN'], permission: 'user:read_all' },
      },
      {
        path: 'directory/customers',
        name: 'console-directory-customers',
        component: () => import('../pages/console/SmCustomerDirectoryPage.vue'),
        meta: { title: 'Tra cứu khách', roles: ['SERVICE_MANAGER', 'ADMIN'], permission: 'user:read_all' },
      },
      {
        path: 'cancellations',
        name: 'console-cancellations',
        component: () => import('../pages/console/ConsoleCancellationsPage.vue'),
        meta: { title: 'Huỷ đơn', roles: ['SERVICE_MANAGER'] },
      },
      {
        path: 'checkin-faces',
        name: 'console-checkin-faces',
        component: () => import('../pages/console/ConsoleCheckinFacesPage.vue'),
        meta: { title: 'Xác nhận khuôn mặt check-in', roles: ['SERVICE_MANAGER', 'ADMIN'] },
      },
      {
        path: 'strikes',
        // Strikes gave way to reputation points (PO 08-09/10/2026).
        redirect: '/console/reputation',
      },
      {
        path: 'reputation',
        name: 'console-reputation',
        component: () => import('../pages/console/ConsoleReputationPage.vue'),
        meta: { title: 'Điểm uy tín', roles: ['SERVICE_MANAGER'], permission: 'strike:read_all' },
      },
      {
        path: 'support',
        name: 'support-queue',
        // V4 W2: SM gets "Hội thoại" (?tab=inbox) and "Hồ sơ" (?tab=cases); Admin keeps the case queue.
        component: () => import('../pages/console/SupportDeskPage.vue'),
        meta: { title: 'Hỗ trợ', roles: ['SERVICE_MANAGER', 'ADMIN'], permission: 'support:read_all' },
      },
      {
        path: 'warranty',
        name: 'console-warranty',
        component: () => import('../pages/console/ConsoleWarrantyPage.vue'),
        // The admin reads the queue and the rates; only a service manager decides (PO 09/10/2026).
        meta: { title: 'Yêu cầu bảo hành', roles: ['SERVICE_MANAGER', 'ADMIN'], permission: 'support:read_all' },
      },
      {
        path: 'warranty/:id',
        name: 'console-warranty-detail',
        component: () => import('../pages/console/ConsoleWarrantyDetailPage.vue'),
        meta: { title: 'Chi tiết bảo hành', roles: ['SERVICE_MANAGER', 'ADMIN'], permission: 'support:read_all' },
      },
      {
        path: 'support/cash/:id',
        name: 'support-cash-detail',
        component: () => import('../pages/console/SupportCashDetailPage.vue'),
        meta: { title: 'Tranh chấp tiền mặt', roles: ['SERVICE_MANAGER'] },
      },
      {
        path: 'support/:id',
        name: 'support-detail',
        component: () => import('../pages/console/SupportDetailPage.vue'),
        meta: { title: 'Chi tiết yêu cầu hỗ trợ', roles: ['SERVICE_MANAGER', 'ADMIN'], permission: 'support:read_all' },
      },
      {
        path: 'catalog',
        name: 'console-catalog',
        component: () => import('../pages/console/CatalogManagementPage.vue'),
        meta: { title: 'Dịch vụ và bảng giá', roles: ['ADMIN'] },
      },
      {
        path: 'service-areas',
        name: 'console-service-areas',
        component: () => import('../pages/console/ServiceAreasPage.vue'),
        meta: { title: 'Khu vực phục vụ', roles: ['SERVICE_MANAGER', 'ADMIN'] },
      },
      {
        path: 'office-visits',
        name: 'console-office-visits',
        component: () => import('../pages/console/ConsoleOfficeVisitsPage.vue'),
        meta: { title: 'Lịch hẹn trụ sở', roles: ['SERVICE_MANAGER', 'ADMIN'] },
      },
      {
        path: 'admin/profile-reviews',
        name: 'admin-profile-reviews',
        component: () => import('../pages/console/admin/AdminProfileReviewsPage.vue'),
        meta: { title: 'Duyệt hồ sơ', roles: ['SERVICE_MANAGER', 'ADMIN'] },
      },
      {
        path: 'admin/visit-offices',
        name: 'admin-visit-offices',
        component: () => import('../pages/console/admin/AdminVisitOfficesPage.vue'),
        meta: { title: 'Trụ sở nhận hồ sơ', roles: ['ADMIN'] },
      },
      {
        path: 'admin/skill-verifications',
        name: 'admin-skill-verifications',
        component: () => import('../pages/console/admin/AdminSkillVerificationsPage.vue'),
        meta: { title: 'Duyệt kỹ năng', roles: ['SERVICE_MANAGER', 'ADMIN'] },
      },
      {
        path: 'admin/technician-directory',
        name: 'admin-technician-directory',
        component: () => import('../pages/console/admin/AdminTechnicianDirectoryPage.vue'),
        meta: { title: 'Tra cứu kỹ thuật viên', roles: ['ADMIN'] },
      },
      {
        path: 'admin/customer-wallets',
        name: 'admin-customer-wallets',
        component: () => import('../pages/console/admin/AdminCustomerWalletsPage.vue'),
        meta: { title: 'Ví khách hàng', roles: ['ADMIN'] },
      },
      {
        path: 'admin/ai-quality',
        name: 'admin-ai-quality',
        component: () => import('../pages/console/admin/AdminAiQualityPage.vue'),
        meta: { title: 'Chất lượng trợ lý AI', roles: ['ADMIN'] },
      },
      {
        path: 'admin/revenue',
        name: 'admin-revenue',
        component: () => import('../pages/console/admin/AdminRevenuePage.vue'),
        meta: { title: 'Doanh thu và lợi nhuận', roles: ['ADMIN'] },
      },
      {
        path: 'admin/payments',
        name: 'admin-payments',
        component: () => import('../pages/console/admin/AdminPaymentsPage.vue'),
        meta: { title: 'Thanh toán', roles: ['ADMIN'] },
      },
      {
        path: 'admin/reviews',
        name: 'admin-reviews',
        component: () => import('../pages/console/admin/AdminReviewsPage.vue'),
        meta: { title: 'Đánh giá của khách', roles: ['ADMIN'] },
      },
      {
        path: 'admin/users',
        name: 'admin-users',
        component: () => import('../pages/console/admin/AdminUsersPage.vue'),
        meta: { title: 'Người dùng', roles: ['ADMIN'] },
      },
      {
        path: 'admin/vouchers',
        name: 'admin-vouchers',
        component: () => import('../pages/console/ConsoleVouchersPage.vue'),
        meta: { title: 'Quản lý ưu đãi', roles: ['ADMIN'] },
      },
      {
        path: 'admin/sm-permissions',
        name: 'admin-sm-permissions',
        component: () => import('../pages/console/admin/AdminSmPermissionsPage.vue'),
        meta: { title: 'Phân quyền quản lý dịch vụ', roles: ['ADMIN'] },
      },
      {
        path: 'admin/broadcast',
        name: 'admin-broadcast',
        component: () => import('../pages/console/admin/AdminBroadcastPage.vue'),
        meta: { title: 'Gửi thông báo', roles: ['ADMIN'] },
      },
      {
        path: 'admin/config',
        name: 'admin-config',
        component: () => import('../pages/console/admin/AdminConfigPage.vue'),
        meta: { title: 'Cấu hình hệ thống', roles: ['ADMIN'] },
      },
      {
        path: 'admin/platform-dues',
        name: 'admin-platform-dues',
        component: () => import('../pages/console/admin/AdminPlatformDuesPage.vue'),
        meta: { title: 'Công nợ nền tảng', roles: ['ADMIN'] },
      },
      {
        path: 'admin/audit-logs',
        name: 'admin-audit-logs',
        component: () => import('../pages/console/admin/AdminAuditLogsPage.vue'),
        meta: { title: 'Nhật ký thao tác', roles: ['ADMIN'] },
      },
      {
        path: 'admin/security',
        name: 'admin-security',
        component: () => import('../pages/console/admin/AdminSecurityPage.vue'),
        meta: { title: 'Giám sát bảo mật', roles: ['ADMIN'] },
      },
    ],
  },

  // ---- 6. Error Pages ----
  {
    path: '/403',
    name: 'forbidden',
    component: () => import('../pages/ForbiddenPage.vue'),
    meta: { title: 'Không có quyền truy cập' },
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('../pages/NotFoundPage.vue'),
    meta: { title: '404 Không tìm thấy' },
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, _from, savedPosition) {
    if (savedPosition) return savedPosition;
    if (to.hash === '#gioi-thieu') return { top: 0, behavior: 'smooth' };
    if (to.hash) return { el: to.hash, top: 80, behavior: 'smooth' };
    return { top: 0 };
  },
});

router.beforeEach(authGuard);

if (typeof window !== 'undefined') {
  window.addEventListener(AUTH_SESSION_INVALIDATED_EVENT, () => {
    const currentRoute = router.currentRoute.value;
    if (currentRoute.meta.requiresAuth && currentRoute.name !== 'login') {
      void router.push({ path: '/login', query: { redirect: currentRoute.fullPath } });
    }
  });
}

export default router;
