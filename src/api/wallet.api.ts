import apiClient from './client';
import type { PaginationMeta } from '../types';

export interface WalletSummary {
  id: string;
  technicianId: string;
  balance: number;
  pendingWithdrawal: number;
  /** Approved and already debited, on its way to the bank. */
  processingWithdrawal: number;
  minimumBalance: number;
  /** Smallest amount one withdrawal may be, set by the backend. */
  minimumWithdrawal: number;
  availableBalance: number;
  withdrawableBalance: number;
  eligibleForJobs: boolean;
  /** V3 C03: security reserve held on the live wallet, already taken out of withdrawableBalance. null: unknown, never 0. */
  securityReserveHeld?: number | null;
  /** FH-13: the live hold of a technician who stopped cooperating; absent when none is held or the server is older. */
  securityHold?: { heldVnd: number; withdrawableVnd: number };
  /** SM-07: whether the technician works with FixHome, apart from the deposit. Absent on an older server. */
  cooperationState?: 'ACTIVE' | 'EXITED';
  /** SM-07: the exit is in force, the minimum is no longer kept back. */
  minimumReleased?: boolean;
  /** SM-07: the part of availableBalance that cannot be withdrawn yet. */
  retainedBalance?: number;
  /** SM-07: when the server confirmed that no old work is left; null until then. */
  obligationsClearedAt?: string | null;
}

/** Keeps the summary as sent and reads securityReserveHeld strictly: an unusable value is unknown (null), not 0. */
function readWalletSummary(summary: WalletSummary): WalletSummary {
  if (!summary || typeof summary !== 'object') return summary;
  const amount = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
  const { securityHold: rawHold, ...rest } = summary as WalletSummary & { securityHold?: { heldVnd?: unknown; withdrawableVnd?: unknown } | null };
  const heldVnd = amount(rawHold?.heldVnd);
  const withdrawableVnd = amount(rawHold?.withdrawableVnd);
  return {
    ...rest,
    securityReserveHeld: amount(summary.securityReserveHeld),
    ...(heldVnd !== null && withdrawableVnd !== null ? { securityHold: { heldVnd, withdrawableVnd } } : {}),
  };
}

export interface TopUpResult {
  success: true;
  paymentId: string;
  /** VNPay page the technician is sent to; the wallet is credited only after it confirms. */
  paymentUrl: string;
  message: string;
}

export const TOP_UP_NOT_STARTED = 'Chưa mở được cổng thanh toán VNPay. Vui lòng thử lại sau.';

export type WalletTxType =
  | 'TOP_UP'
  | 'WITHDRAW'
  | 'WITHDRAW_REFUND'
  | 'ONLINE_EARNING'
  | 'PLATFORM_FEE'
  | 'ADJUSTMENT'
  /** The technician's share of a guarantee kept by a manager's decision. */
  | 'guarantee_compensation';

export interface WalletTransaction {
  id: string;
  walletId: string;
  type: WalletTxType;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  referenceType?: string | null;
  referenceId?: string | null;
  idempotencyKey?: string | null;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  /** L08: sign read from the balance (balanceAfter − balanceBefore), not guessed from the type. */
  direction?: 'credit' | 'debit' | null;
  signedAmount?: number | null;
  /** L08: what the line belongs to, resolved by the server. Order fields are null when the viewer may not read them. */
  link?: WalletTransactionLink | null;
}

export interface WalletTransactionLink {
  source: string;
  serviceOrderId: string | null;
  serviceOrderCode: string | null;
  warrantyClaimId: string | null;
  withdrawalRequestId: string | null;
  withdrawalStatus: WithdrawalReqStatus | null;
  voucherEntryKind: string | null;
  /** The technician's share of a kept guarantee: the manager's reason and the case. */
  guaranteeReason?: string | null;
  guaranteeCaseId?: string | null;
}

/**
 * L08 filters for one technician's ledger, as the server reads them.
 * dateFrom/dateTo are ISO instants with a time zone, [dateFrom, dateTo). serviceOrderId and orderCode never travel together.
 */
export interface WalletLedgerFilters {
  type?: string;
  dateFrom?: string;
  dateTo?: string;
  serviceOrderId?: string;
  orderCode?: string;
}

/** L08: period totals of one wallet. A figure the server is not sure of is null, never 0. */
export interface WalletLedgerSummary {
  walletId: string;
  technicianId: string;
  asOf: string;
  currentBalance: number | null;
  balanceBeforeLedger: number | null;
  period: {
    dateFrom: string | null;
    dateTo: string | null;
    count: number | null;
    openingBalance: number | null;
    credits: number | null;
    debits: number | null;
    net: number | null;
    closingBalance: number | null;
  };
  /** The subset the filters pick (type, order, reference); null when nothing beyond the dates is filtered. */
  filtered: {
    filters: Record<string, string | null>;
    count: number | null;
    credits: number | null;
    debits: number | null;
    net: number | null;
  } | null;
  integrity: 'OK' | 'LEDGER_INCONSISTENT' | string;
  inconsistentRows: number | null;
}

export type WalletLedgerQuery = WalletLedgerFilters & { page?: number; limit?: number };

export type WithdrawalReqStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SUCCESS'
  | 'REJECTED'
  | 'FAILED';

export interface WithdrawalRequest {
  id: string;
  walletId: string;
  technicianId: string;
  amount: number;
  bankBin?: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountName: string | null;
  status: WithdrawalReqStatus;
  requestedAt: string;
  processedAt?: string | null;
  processedByUserId?: string | null;
  rejectReason?: string | null;
  /** payOS payout trail. */
  payoutId?: string | null;
  payoutState?: string | null;
  /** Reference the bank printed on the transfer: proof the money moved. */
  payoutBankReference?: string | null;
  payoutAttemptedAt?: string | null;
  failureReason?: string | null;
  refundTransactionId?: string | null;
  technician?: {
    id: string;
    fullName: string;
    phoneNumber?: string | null;
    email?: string | null;
    avatarUrl?: string | null;
  } | null;
}

/** A bank that can receive payouts, keyed by the BIN payOS routes on. */
export interface BankOption {
  bin: string;
  code: string;
  shortName: string;
  name: string;
}

/** The one account a technician's withdrawals are paid to. */
export interface BankAccount {
  bankBin: string;
  bankCode: string;
  bankName: string;
  accountNumber: string;
  /** Upper case, no accents, exactly as the bank prints it. */
  accountName: string;
  updatedAt: string;
}

export interface PayoutOverview {
  /** 'disabled' when payOS is not configured: nothing can be paid out. */
  provider: 'payos' | 'disabled';
  sourceBalance: number | null;
  paidOut: { count: number; amount: number };
  processing: { count: number; amount: number };
  pending: { count: number; amount: number };
  failed: { count: number; amount: number };
}

/** What the approval endpoint answers: the withdrawal plus a sentence for the UI. */
export type WithdrawalDecision = WithdrawalRequest & { message: string };

export interface WalletListItem {
  id: string;
  technicianId: string;
  balance: number;
  minimumBalance?: number;
  updatedAt: string;
  eligibleForJobs: boolean;
  technician: {
    id: string;
    fullName: string;
    /** D4: masked for a service manager, in full for an Admin; null when the account has none. */
    phoneNumber: string | null;
    email: string | null;
    avatarUrl?: string | null;
  };
}

export interface WalletConfig {
  minimumWalletBalance: number;
  platformFeeRateBps: number;
  platformFeePercent: string;
}

export interface PaginatedResult<T> {
  data: T[];
  meta: PaginationMeta;
}

export const walletApi = {
  // ---- TECHNICIAN ENDPOINTS ----
  async getMyWallet(): Promise<WalletSummary> {
    const res = await apiClient.get<{ data: WalletSummary }>('/technician/wallet');
    return readWalletSummary(res.data.data);
  },

  async getMyTransactions(query?: {
    page?: number;
    limit?: number;
    type?: string;
  }): Promise<PaginatedResult<WalletTransaction>> {
    const res = await apiClient.get<{
      data: WalletTransaction[];
      meta: PaginationMeta;
    }>('/technician/wallet/transactions', { params: query });
    return res.data;
  },

  /**
   * Starts a VNPay top-up. Money only reaches the wallet after VNPay confirms
   * the payment, so a reply without a payment link is a failure, never an
   * instant credit. A refusal from the server (for example the payment gateway
   * not being open yet) is thrown as-is so the screen shows its message.
   */
  async topUp(amount: number, idempotencyKey?: string): Promise<TopUpResult> {
    const key =
      idempotencyKey ||
      `TOPUP_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    // The server's response envelope lifts `success` and `message` out of the
    // controller's reply, so they sit beside `data`, not inside it.
    const res = await apiClient.post<{
      success?: boolean;
      message?: string;
      data?: { paymentId?: string; paymentUrl?: string | null };
    }>('/technician/wallet/top-up', { amount: Number(amount), idempotencyKey: key });
    const payload = res.data?.data;
    const paymentUrl = typeof payload?.paymentUrl === 'string' ? payload.paymentUrl.trim() : '';
    if (res.data?.success === false || !paymentUrl) {
      throw new Error(TOP_UP_NOT_STARTED);
    }
    return {
      success: true,
      paymentId: payload?.paymentId ?? '',
      paymentUrl,
      message: res.data?.message ?? '',
    };
  },

  // ---- BANK ACCOUNT ----
  async listBanks(): Promise<BankOption[]> {
    const res = await apiClient.get<{ data: BankOption[] }>('/technician/wallet/banks');
    return res.data.data;
  },

  /** Null until the technician has saved one. */
  async getMyBankAccount(): Promise<BankAccount | null> {
    const res = await apiClient.get<{ data: BankAccount | null }>(
      '/technician/wallet/bank-account',
    );
    return res.data.data ?? null;
  },

  async saveMyBankAccount(dto: {
    bankBin: string;
    accountNumber: string;
    accountName: string;
  }): Promise<BankAccount> {
    const res = await apiClient.put<{ data: BankAccount }>(
      '/technician/wallet/bank-account',
      dto,
    );
    return res.data.data;
  },

  /**
   * Withdraw and pay out at once: there is no approval step. Resolves with
   * where the payout ended up — SUCCESS, PROCESSING (bank still working) or
   * FAILED (money back in the wallet) — plus a sentence to show.
   *
   * Only the amount travels: the money always goes to the saved account,
   * which is the one checked against the KYC name.
   */
  async requestWithdrawal(amount: number): Promise<WithdrawalDecision> {
    const res = await apiClient.post<{ data: WithdrawalDecision }>(
      '/technician/wallet/withdrawals',
      { amount },
    );
    return res.data.data;
  },

  async getMyWithdrawals(query?: {
    page?: number;
    limit?: number;
    status?: string;
  }): Promise<PaginatedResult<WithdrawalRequest>> {
    const res = await apiClient.get<{
      data: WithdrawalRequest[];
      meta: PaginationMeta;
    }>('/technician/wallet/withdrawals', { params: query });
    return res.data;
  },

  // ---- SERVICE MANAGER & ADMIN ENDPOINTS ----
  async listWallets(query?: {
    page?: number;
    limit?: number;
    search?: string;
    /** W-9: the server filters on `eligible=true|false`, it has no `status` for wallets. */
    eligible?: boolean;
  }): Promise<PaginatedResult<WalletListItem>> {
    const res = await apiClient.get<{
      data: WalletListItem[];
      meta: PaginationMeta;
    }>('/service-manager/wallets', {
      params: { ...query, eligible: query?.eligible === undefined ? undefined : String(query.eligible) },
    });
    return res.data;
  },

  async getWalletDetail(technicianId: string): Promise<WalletSummary> {
    const res = await apiClient.get<{ data: WalletSummary }>(
      `/service-manager/wallets/${technicianId}`,
    );
    return readWalletSummary(res.data.data);
  },

  async getWalletTransactions(
    technicianId: string,
    query?: WalletLedgerQuery,
  ): Promise<PaginatedResult<WalletTransaction> & { meta: PaginationMeta & { linksAvailable?: boolean; linksUnavailableReason?: string | null } }> {
    const res = await apiClient.get<{
      data: WalletTransaction[];
      meta: PaginationMeta & { linksAvailable?: boolean; linksUnavailableReason?: string | null };
    }>(`/service-manager/wallets/${technicianId}/transactions`, { params: query });
    return res.data;
  },

  /** L08: period and filtered totals, same filters as the list without paging. */
  async getWalletTransactionSummary(
    technicianId: string,
    filters?: WalletLedgerFilters,
  ): Promise<WalletLedgerSummary> {
    const res = await apiClient.get<{ data: WalletLedgerSummary }>(
      `/service-manager/wallets/${technicianId}/transactions/summary`,
      { params: filters },
    );
    return res.data.data;
  },

  async listWithdrawals(query?: {
    page?: number;
    limit?: number;
    status?: string;
    technicianId?: string;
    /** Vietnam days, YYYY-MM-DD, both included: the day it was asked for (PO 23/12/2026). */
    from?: string;
    to?: string;
  }): Promise<PaginatedResult<WithdrawalRequest>> {
    const res = await apiClient.get<{
      data: WithdrawalRequest[];
      meta: PaginationMeta;
    }>('/service-manager/withdrawals', { params: query });
    return res.data;
  },

  /** Ask payOS again about a payout that is still PROCESSING. */
  async reconcileWithdrawal(id: string): Promise<WithdrawalDecision> {
    const res = await apiClient.post<{ data: WithdrawalDecision }>(
      `/service-manager/withdrawals/${id}/reconcile`,
    );
    return res.data.data;
  },

  async getPayoutOverview(): Promise<PayoutOverview> {
    const res = await apiClient.get<{ data: PayoutOverview }>(
      '/service-manager/withdrawals/payout-overview',
    );
    return res.data.data;
  },

  // ---- ADMIN-ONLY ENDPOINTS ----
  async adminAdjustBalance(
    technicianId: string,
    dto: { type: 'CREDIT' | 'DEBIT'; amount: number; reason: string },
  ): Promise<{ success: boolean; balanceAfter: number; transactionId: string; message: string }> {
    const res = await apiClient.post<{
      data: { success: boolean; balanceAfter: number; transactionId: string; message: string };
    }>(`/admin/wallets/${technicianId}/adjustments`, dto);
    return res.data.data;
  },

  async getWalletConfig(): Promise<WalletConfig> {
    const res = await apiClient.get<{ data: WalletConfig }>('/admin/wallet-config');
    return res.data.data;
  },

  async updateWalletConfig(dto: {
    minimumWalletBalance?: number;
    platformFeeRateBps?: number;
  }): Promise<WalletConfig> {
    const res = await apiClient.patch<{ data: WalletConfig }>('/admin/wallet-config', dto);
    return res.data.data;
  },
};
