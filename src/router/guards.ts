// src/router/guards.ts
import type { NavigationGuardNext, RouteLocationNormalized } from 'vue-router';
import { useAuthStore } from '../stores';
import { technicianOnboardingApi } from '../api/technician-onboarding.api';
import { getHttpStatus } from '../api/client';

export async function authGuard(
  to: RouteLocationNormalized,
  _from: RouteLocationNormalized,
  next: NavigationGuardNext,
) {
  const authStore = useAuthStore();

  // If token exists in storage but profile not yet in memory, fetch it
  if (authStore.token && !authStore.user) {
    try {
      await authStore.fetchProfile();
    } catch (error) {
      if (getHttpStatus(error) === 403) return next('/403');
      return next(false);
    }
  }

  // 1. Guest only pages (login, register)
  if (to.meta.guestOnly && authStore.isAuthenticated) {
    const role = authStore.userRole;
    if (role === 'ADMIN' || role === 'SERVICE_MANAGER') {
      return next('/console');
    }
    if (role === 'TECHNICIAN') {
      return next('/tech');
    }
    return next('/app');
  }

  // 2. Requires Authentication
  if (to.meta.requiresAuth && !authStore.isAuthenticated) {
    return next({ path: '/login', query: { redirect: to.fullPath } });
  }

  // 3. Role enforcement (P6.3: never redirect to login on role failure, redirect to /403)
  if (to.meta.roles && Array.isArray(to.meta.roles)) {
    const hasRole = authStore.hasAnyRole(to.meta.roles as string[]);
    if (!hasRole) {
      return next('/403');
    }
  }

  // 4. Permission enforcement (D-18 / P6.3)
  if (to.meta.permission && typeof to.meta.permission === 'string') {
    const hasPerm = authStore.hasPermission(to.meta.permission);
    if (!hasPerm) {
      return next('/403');
    }
  }

  if (authStore.userRole === 'TECHNICIAN' && /^\/tech(?:\/|$)/.test(to.path)
      && !['technician-onboarding', 'technician-office-visit'].includes(String(to.name))) {
    const userId = authStore.user?.id;
    try {
      const status = await technicianOnboardingApi.getStatus();
      if (authStore.user?.id !== userId || !authStore.isAuthenticated) return next(false);
      if (status?.onboardingStatus !== 'approved') return next('/tech/onboarding');
    } catch {
      return next('/tech/onboarding');
    }
  }

  next();
}
