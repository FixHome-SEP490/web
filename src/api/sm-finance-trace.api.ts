import apiClient, { staffKycRequestConfig, type StaffKycRequestScope } from './client';

export type FinanceTraceScope = 'SOLO' | 'VISIT_GROUP';
export type FinanceTraceAllocation = {
  invoiceId?: string;
  serviceOrderId?: string;
  amount?: number | null;
  originalGrossVnd?: number | null;
  eligibleBaseVnd?: number | null;
  subsidyVnd?: number | null;
  customerDueVnd?: number | null;
};
export interface FinanceTraceInvoiceItem {
  id: string; type: string | null; quantity: number | null; unitPrice: number | null; lineTotal: number | null;
  partSource: string | null; partWarrantyOption: string | null; warrantyFee: number | null; warrantyDaysSnapshot: number | null;
}
export interface FinanceTraceInvoice {
  id: string; issuedAt: string | null; paidAt: string | null; paymentStatus: string | null;
  laborTotal: number | null; partsTotal: number | null; fixHomePartsTotal: number | null; technicianPartsTotal: number | null;
  technicianPartWarrantyFeeTotal: number | null; shippingFee: number | null; shippingPolicyVersion: string | null;
  customerShippingShare: number | null; technicianShippingShare: number | null; grandTotal: number | null;
  commissionBase: string | null; commissionRateSnapshot: number | null; commissionAmount: number | null;
  voucherDiscount: null; amountDue: null; items: FinanceTraceInvoiceItem[];
  /** PO 21/12/2026: withheld from the technician's payout, never part of grandTotal. Null on an older backend. */
  partsWarrantyOpsFee: number | null; partsWarrantyOpsRateSnapshot: number | null;
}
export interface FinanceTracePaymentAttempt {
  id: string; source: string; purpose: string | null; amount: number | null; currency: string | null; mode: string | null;
  provider: string | null; status: string | null; failureCode: string | null; requestedAt: string | null; verifiedAt: string | null; expiresAt: string | null;
}
export interface FinanceTraceCashSettlement {
  id: string; status: string | null; declaredAmount: number | null; declaredAt: string | null;
  confirmedAmount: number | null; confirmedAt: string | null; resolvedAt: string | null;
}
export interface FinanceTraceCashIntent {
  id: string; scopeKind: FinanceTraceScope; status: string | null; grossVnd: number | null; customerDueVnd: number | null;
  receivedAmountVnd?: number | null; groupReceivedAmountVnd?: number | null; receivedAt: string | null;
  cashSettlementId: string | null; visitGroupPaymentId: string | null;
}
export interface FinanceTraceGroupPayment {
  id: string; rail: string | null; status: string | null; amount: number | null; selectedAllocation: FinanceTraceAllocation;
  requestedAt: string | null; verifiedAt: string | null; failureCode: string | null;
}
export interface FinanceTraceDue {
  id: string; laborTotalSnapshot: number | null; commissionRateSnapshot: number | null; dueAmount: number | null;
  status: string | null; paidAt?: string | null; dueDate?: string | null; settledAt?: string | null;
  invoiceId?: string | null; fixHomePartsTotalSnapshot?: number | null; commissionAmountSnapshot?: number | null;
}
export interface FinanceTraceWalletEntry {
  id: string; type: string | null; amount: number | null; source: string; referenceType?: string; referenceId?: string; createdAt: string | null;
  direction: 'credit' | 'debit' | null;
}
export interface FinanceTraceRefund {
  totalRefundedVnd: null;
  customerWalletTransactions: Array<{ id: string; amount: number | null; createdAt: string | null; warrantyClaimId: string | null }>;
  supportCasesAvailable: boolean;
  supportCases: Array<{ id: string; caseType: string | null; status: string | null; resolutionCode: string | null; amount: number | null; voucherGrossRefundVnd: number | null; liableParty: string | null; resolvedAt: string | null }>;
}
export type FinanceTraceWarrantyKind = 'handover_advance' | 'handover_refund' | 'replacement_payout' | 'replacement_visit' | 'unfixed_charge' | 'parts_charge';
export interface FinanceTraceWarrantyClaim {
  id: string; status: string | null; handoverCount: number | null; refundAmount: number | null;
  handovers: Array<{ sequence: number | null; advanceAmount: number | null; charged: boolean; refundedAt: string | null; platformCoveredAmount: number | null }>;
  walletTransactions: Array<{ id: string; kind: FinanceTraceWarrantyKind | null; direction: 'credit' | 'debit' | null; amount: number | null; createdAt: string | null }>;
}
export interface FinanceTracePart { id: string; name: string; status: string | null; referencePriceVnd: number | null; billed: boolean; warrantyClaimId: string | null; warrantyDays: number | null }
export interface FinanceTraceVoucherLink {
  id: string; scopeKind: FinanceTraceScope; rail: string | null; originalGrossVnd?: number | null;
  eligibleBaseVnd?: number | null; subsidyVnd?: number | null; customerDueVnd?: number | null;
  invoiceId?: string; serviceOrderId?: string;
}
export interface FinanceTraceGuaranteeEntry { id: string; side: 'CUSTOMER' | 'TECHNICIAN'; kind: 'HOLD' | 'RELEASE' | 'APPLY' | 'COMPENSATION'; amountVnd: number | null; createdAt: string | null }
/** The customer's booking guarantee; exists with or without an invoice. */
export interface FinanceTraceGuarantee {
  /** Null: a state the server does not know. A VISIT_GROUP one is shared: every order of the visit reads the same amounts. */
  id: string; scope: 'BOOKING' | 'VISIT_GROUP'; status: string | null; amountVnd: number | null; heldAt: string | null; settledAt: string | null;
  releasedVnd: number | null; appliedVnd: number | null; retainedVnd: number | null; technicianShareVnd: number | null; platformShareVnd: number | null;
  /** The part of appliedVnd that paid this order's invoice. */
  appliedToOrderVnd: number | null;
  technicianShareBps: number | null; reasonText: string | null; supportCaseId: string | null; ledger: FinanceTraceGuaranteeEntry[];
}
export interface FinanceTrace {
  orderId: string; orderCode: string; orderStatus: string | null; paymentStatus: string | null; scope: FinanceTraceScope;
  visitGroupId: string | null; invoice: FinanceTraceInvoice | null; paymentAttempts: FinanceTracePaymentAttempt[];
  cashSettlement: FinanceTraceCashSettlement | null; cashIntents: FinanceTraceCashIntent[];
  visitGroupPayment: { visitGroupId: string | null; payments: FinanceTraceGroupPayment[] } | null;
  dues: { commissionDues: FinanceTraceDue[]; platformDues: FinanceTraceDue[] };
  technicianWalletTransactions: FinanceTraceWalletEntry[];
  refunds: FinanceTraceRefund;
  warranty: { claims: FinanceTraceWarrantyClaim[] };
  parts: FinanceTracePart[];
  /** Null: the server confirms there is none. Absent: it could not be read, or an older server does not send it. */
  guarantee?: FinanceTraceGuarantee | null;
  voucherFunding: { available: boolean; link: FinanceTraceVoucherLink | null; entries: Array<{ id: string; invoiceId: string; kind: string | null; amountVnd: number | null; createdAt: string | null }> };
  dataAvailability: { voucherLedgerAvailable: boolean };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid finance trace ${field}.`);
  return value as Record<string, unknown>;
}
function string(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Invalid finance trace ${field}.`);
  return value.trim();
}
function nullableString(value: unknown, field: string): string | null {
  if (value === null) return null;
  return string(value, field);
}
function nullableAmount(value: unknown, field: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid finance trace ${field}.`);
  return value;
}
function optionalAmount(item: Record<string, unknown>, field: string): number | null | undefined {
  return field in item ? nullableAmount(item[field], field) : undefined;
}
function nullableRate(value: unknown, field: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) throw new Error(`Invalid finance trace ${field}.`);
  return value;
}
function nullableDate(value: unknown, field: string): string | null {
  if (value === null) return null;
  const date = string(value, field);
  if (!Number.isFinite(Date.parse(date))) throw new Error(`Invalid finance trace ${field}.`);
  return date;
}
function optionalDate(item: Record<string, unknown>, field: string): string | null | undefined {
  return field in item ? nullableDate(item[field], field) : undefined;
}
function list<T>(value: unknown, field: string, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new Error(`Invalid finance trace ${field}.`);
  return value.map(parse);
}
function nullableObject(value: unknown, field: string): Record<string, unknown> | null {
  return value === null ? null : object(value, field);
}
function allocation(value: unknown): FinanceTraceAllocation {
  const item = object(value, 'allocation');
  const out: FinanceTraceAllocation = {};
  if ('invoiceId' in item) out.invoiceId = nullableString(item.invoiceId, 'allocation.invoiceId') ?? undefined;
  if ('serviceOrderId' in item) out.serviceOrderId = nullableString(item.serviceOrderId, 'allocation.serviceOrderId') ?? undefined;
  for (const field of ['amount', 'customerDueVnd', 'originalGrossVnd', 'eligibleBaseVnd', 'subsidyVnd'] as const) {
    const n = optionalAmount(item, field);
    if (n !== undefined) out[field] = n;
  }
  return out;
}
function invoiceItem(value: unknown): FinanceTraceInvoiceItem {
  const x = object(value, 'invoice item');
  return { id: string(x.id, 'invoice item id'), type: nullableString(x.type, 'invoice item type'), quantity: x.quantity === null ? null : nullableAmount(x.quantity, 'invoice item quantity'), unitPrice: nullableAmount(x.unitPrice, 'invoice item unitPrice'), lineTotal: nullableAmount(x.lineTotal, 'invoice item lineTotal'), partSource: nullableString(x.partSource, 'invoice item partSource'), partWarrantyOption: nullableString(x.partWarrantyOption, 'invoice item partWarrantyOption'), warrantyFee: nullableAmount(x.warrantyFee, 'invoice item warrantyFee'), warrantyDaysSnapshot: x.warrantyDaysSnapshot === null ? null : nullableAmount(x.warrantyDaysSnapshot, 'invoice item warrantyDaysSnapshot') };
}
function invoice(value: unknown): FinanceTraceInvoice {
  const x = object(value, 'invoice');
  const policy = nullableString(x.shippingPolicyVersion, 'invoice shippingPolicyVersion');
  const commissionBase = nullableString(x.commissionBase, 'invoice commissionBase');
  if (policy !== null && !['LEGACY_100_0', 'W3_70_30_V1'].includes(policy)) throw new Error('Invalid finance trace invoice shippingPolicyVersion.');
  if (commissionBase !== null && !['LABOR', 'LABOR_AND_FIXHOME_PARTS'].includes(commissionBase)) throw new Error('Invalid finance trace invoice commissionBase.');
  if (x.voucherDiscount !== null || x.amountDue !== null) throw new Error('Invalid finance trace invoice nullable totals.');
  return { id: string(x.id, 'invoice id'), issuedAt: nullableDate(x.issuedAt, 'invoice issuedAt'), paidAt: nullableDate(x.paidAt, 'invoice paidAt'), paymentStatus: nullableString(x.paymentStatus, 'invoice paymentStatus'), laborTotal: nullableAmount(x.laborTotal, 'invoice laborTotal'), partsTotal: nullableAmount(x.partsTotal, 'invoice partsTotal'), fixHomePartsTotal: nullableAmount(x.fixHomePartsTotal, 'invoice fixHomePartsTotal'), technicianPartsTotal: nullableAmount(x.technicianPartsTotal, 'invoice technicianPartsTotal'), technicianPartWarrantyFeeTotal: nullableAmount(x.technicianPartWarrantyFeeTotal, 'invoice technicianPartWarrantyFeeTotal'), shippingFee: nullableAmount(x.shippingFee, 'invoice shippingFee'), shippingPolicyVersion: policy, customerShippingShare: nullableAmount(x.customerShippingShare, 'invoice customerShippingShare'), technicianShippingShare: nullableAmount(x.technicianShippingShare, 'invoice technicianShippingShare'), grandTotal: nullableAmount(x.grandTotal, 'invoice grandTotal'), commissionBase, commissionRateSnapshot: nullableRate(x.commissionRateSnapshot, 'invoice commissionRateSnapshot'), commissionAmount: nullableAmount(x.commissionAmount, 'invoice commissionAmount'), voucherDiscount: null, amountDue: null, items: list(x.items, 'invoice items', invoiceItem), partsWarrantyOpsFee: null, partsWarrantyOpsRateSnapshot: null };
}
function paymentAttempt(value: unknown): FinanceTracePaymentAttempt {
  const x = object(value, 'payment attempt');
  return { id: string(x.id, 'payment attempt id'), source: string(x.source, 'payment attempt source'), purpose: nullableString(x.purpose, 'payment attempt purpose'), amount: nullableAmount(x.amount, 'payment attempt amount'), currency: nullableString(x.currency, 'payment attempt currency'), mode: nullableString(x.mode, 'payment attempt mode'), provider: nullableString(x.provider, 'payment attempt provider'), status: nullableString(x.status, 'payment attempt status'), failureCode: nullableString(x.failureCode, 'payment attempt failureCode'), requestedAt: nullableDate(x.requestedAt, 'payment attempt requestedAt'), verifiedAt: nullableDate(x.verifiedAt, 'payment attempt verifiedAt'), expiresAt: nullableDate(x.expiresAt, 'payment attempt expiresAt') };
}
function cashSettlement(value: unknown): FinanceTraceCashSettlement {
  const x = object(value, 'cash settlement');
  return { id: string(x.id, 'cash settlement id'), status: nullableString(x.status, 'cash settlement status'), declaredAmount: nullableAmount(x.declaredAmount, 'cash declaredAmount'), declaredAt: nullableDate(x.declaredAt, 'cash declaredAt'), confirmedAmount: nullableAmount(x.confirmedAmount, 'cash confirmedAmount'), confirmedAt: nullableDate(x.confirmedAt, 'cash confirmedAt'), resolvedAt: nullableDate(x.resolvedAt, 'cash resolvedAt') };
}
function cashIntent(value: unknown): FinanceTraceCashIntent {
  const x = object(value, 'cash intent');
  if (x.scopeKind !== 'SOLO' && x.scopeKind !== 'VISIT_GROUP') throw new Error('Invalid finance trace cash scope.');
  const out: FinanceTraceCashIntent = { id: string(x.id, 'cash intent id'), scopeKind: x.scopeKind, status: nullableString(x.status, 'cash intent status'), grossVnd: nullableAmount(x.grossVnd, 'cash grossVnd'), customerDueVnd: nullableAmount(x.customerDueVnd, 'cash customerDueVnd'), receivedAt: nullableDate(x.receivedAt, 'cash receivedAt'), cashSettlementId: nullableString(x.cashSettlementId, 'cash cashSettlementId'), visitGroupPaymentId: nullableString(x.visitGroupPaymentId, 'cash visitGroupPaymentId') };
  if ('receivedAmountVnd' in x) out.receivedAmountVnd = nullableAmount(x.receivedAmountVnd, 'cash receivedAmountVnd');
  if ('groupReceivedAmountVnd' in x) out.groupReceivedAmountVnd = nullableAmount(x.groupReceivedAmountVnd, 'cash groupReceivedAmountVnd');
  return out;
}
function due(value: unknown): FinanceTraceDue {
  const x = object(value, 'due');
  return { id: string(x.id, 'due id'), laborTotalSnapshot: nullableAmount(x.laborTotalSnapshot, 'due laborTotalSnapshot'), commissionRateSnapshot: nullableRate(x.commissionRateSnapshot, 'due commissionRateSnapshot'), dueAmount: nullableAmount(x.dueAmount, 'due dueAmount'), status: nullableString(x.status, 'due status'), ...(optionalDate(x, 'paidAt') !== undefined ? { paidAt: optionalDate(x, 'paidAt') } : {}), ...(optionalDate(x, 'dueDate') !== undefined ? { dueDate: optionalDate(x, 'dueDate') } : {}), ...(optionalDate(x, 'settledAt') !== undefined ? { settledAt: optionalDate(x, 'settledAt') } : {}), ...(x.invoiceId !== undefined ? { invoiceId: nullableString(x.invoiceId, 'due invoiceId') } : {}), ...(x.fixHomePartsTotalSnapshot !== undefined ? { fixHomePartsTotalSnapshot: nullableAmount(x.fixHomePartsTotalSnapshot, 'due fixHomePartsTotalSnapshot') } : {}), ...(x.commissionAmountSnapshot !== undefined ? { commissionAmountSnapshot: nullableAmount(x.commissionAmountSnapshot, 'due commissionAmountSnapshot') } : {}) };
}
function walletEntry(value: unknown): FinanceTraceWalletEntry {
  const x = object(value, 'wallet entry');
  const source = string(x.source, 'wallet source');
  if (source !== 'service_order' && source !== 'voucher_funding') throw new Error('Invalid finance trace wallet source.');
  return { id: string(x.id, 'wallet entry id'), type: nullableString(x.type, 'wallet type'), amount: nullableAmount(x.amount, 'wallet amount'), source, ...(x.referenceType !== undefined ? { referenceType: string(x.referenceType, 'wallet referenceType') } : {}), ...(x.referenceId !== undefined ? { referenceId: string(x.referenceId, 'wallet referenceId') } : {}), createdAt: nullableDate(x.createdAt, 'wallet createdAt'), direction: null };
}
function refund(value: unknown): FinanceTraceRefund {
  const x = object(value, 'refunds');
  if (x.totalRefundedVnd !== null || typeof x.supportCasesAvailable !== 'boolean') throw new Error('Invalid finance trace refunds.');
  return { totalRefundedVnd: null, customerWalletTransactions: list(x.customerWalletTransactions, 'refund wallet entries', row => { const r = object(row, 'refund wallet entry'); return { id: string(r.id, 'refund wallet entry id'), amount: nullableAmount(r.amount, 'refund amount'), createdAt: nullableDate(r.createdAt, 'refund createdAt'), warrantyClaimId: null }; }), supportCasesAvailable: x.supportCasesAvailable, supportCases: list(x.supportCases, 'support cases', row => { const r = object(row, 'support case'); return { id: string(r.id, 'support case id'), caseType: nullableString(r.caseType, 'support case type'), status: nullableString(r.status, 'support case status'), resolutionCode: nullableString(r.resolutionCode, 'support resolution'), amount: nullableAmount(r.amount, 'support amount'), voucherGrossRefundVnd: nullableAmount(r.voucherGrossRefundVnd, 'support voucher gross refund'), liableParty: nullableString(r.liableParty, 'support liable party'), resolvedAt: nullableDate(r.resolvedAt, 'support resolvedAt') }; }) };
}
function voucherFunding(value: unknown): FinanceTrace['voucherFunding'] {
  const x = object(value, 'voucher funding');
  if (typeof x.available !== 'boolean') throw new Error('Invalid finance trace voucher availability.');
  const link = x.link === null ? null : (() => { const l = object(x.link, 'voucher link'); if (l.scopeKind !== 'SOLO' && l.scopeKind !== 'VISIT_GROUP') throw new Error('Invalid finance trace voucher scope.'); const out: FinanceTraceVoucherLink = { id: string(l.id, 'voucher link id'), scopeKind: l.scopeKind, rail: nullableString(l.rail, 'voucher rail') }; for (const field of ['originalGrossVnd', 'eligibleBaseVnd', 'subsidyVnd', 'customerDueVnd'] as const) { const n = optionalAmount(l, field); if (n !== undefined) out[field] = n; } if ('invoiceId' in l) out.invoiceId = nullableString(l.invoiceId, 'voucher invoiceId') ?? undefined; if ('serviceOrderId' in l) out.serviceOrderId = nullableString(l.serviceOrderId, 'voucher serviceOrderId') ?? undefined; return out; })();
  return { available: x.available, link, entries: list(x.entries, 'voucher entries', row => { const e = object(row, 'voucher entry'); return { id: string(e.id, 'voucher entry id'), invoiceId: string(e.invoiceId, 'voucher invoiceId'), kind: nullableString(e.kind, 'voucher kind'), amountVnd: nullableAmount(e.amountVnd, 'voucher amount'), createdAt: nullableDate(e.createdAt, 'voucher createdAt') }; }) };
}

function normalizeFinanceTrace(value: unknown, expectedOrderId: string, includeSupport: boolean): FinanceTrace {
  const x = object(value, 'response');
  const orderId = string(x.orderId, 'orderId');
  if (orderId !== expectedOrderId) throw new Error('Finance trace order does not match the open order.');
  if (x.scope !== 'SOLO' && x.scope !== 'VISIT_GROUP') throw new Error('Invalid finance trace scope.');
  const dues = object(x.dues, 'dues');
  const group = nullableObject(x.visitGroupPayment, 'visitGroupPayment');
  const availability = object(x.dataAvailability, 'dataAvailability');
  if (typeof availability.voucherLedgerAvailable !== 'boolean') throw new Error('Invalid finance trace voucher availability.');
  const refunds = refund(x.refunds);
  if (!includeSupport) { refunds.supportCasesAvailable = false; refunds.supportCases = []; }
  else if (!refunds.supportCasesAvailable) refunds.supportCases = [];
  const result: FinanceTrace = {
    orderId, orderCode: string(x.orderCode, 'orderCode'), orderStatus: nullableString(x.orderStatus, 'orderStatus'), paymentStatus: nullableString(x.paymentStatus, 'paymentStatus'), scope: x.scope,
    visitGroupId: nullableString(x.visitGroupId, 'visitGroupId'), invoice: x.invoice === null ? null : invoice(x.invoice), paymentAttempts: list(x.paymentAttempts, 'payment attempts', paymentAttempt),
    cashSettlement: x.cashSettlement === null ? null : cashSettlement(x.cashSettlement), cashIntents: list(x.cashIntents, 'cash intents', cashIntent),
    visitGroupPayment: group ? { visitGroupId: nullableString(group.visitGroupId, 'visit group id'), payments: list(group.payments, 'visit group payments', row => { const p = object(row, 'visit group payment'); return { id: string(p.id, 'visit group payment id'), rail: nullableString(p.rail, 'visit group rail'), status: nullableString(p.status, 'visit group status'), amount: nullableAmount(p.amount, 'visit group amount'), selectedAllocation: allocation(p.selectedAllocation), requestedAt: nullableDate(p.requestedAt, 'visit group requestedAt'), verifiedAt: nullableDate(p.verifiedAt, 'visit group verifiedAt'), failureCode: nullableString(p.failureCode, 'visit group failureCode') }; }) } : null,
    dues: { commissionDues: list(dues.commissionDues, 'commission dues', due), platformDues: list(dues.platformDues, 'platform dues', due) },
    technicianWalletTransactions: list(x.technicianWalletTransactions, 'technician wallet entries', walletEntry), refunds,
    voucherFunding: voucherFunding(x.voucherFunding), dataAvailability: { voucherLedgerAvailable: availability.voucherLedgerAvailable },
    warranty: { claims: [] }, parts: [],
  };
  // Fields added 21/12/2026 are read leniently so an older backend still renders.
  const raw = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
  const amount = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null);
  const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
  const dir = (value: unknown): 'credit' | 'debit' | null => (value === 'credit' || value === 'debit' ? value : null);
  if (result.invoice) {
    const inv = raw(x.invoice);
    result.invoice.partsWarrantyOpsFee = amount(inv.partsWarrantyOpsFee);
    result.invoice.partsWarrantyOpsRateSnapshot = typeof inv.partsWarrantyOpsRateSnapshot === 'number' && inv.partsWarrantyOpsRateSnapshot >= 0 && inv.partsWarrantyOpsRateSnapshot <= 1 ? inv.partsWarrantyOpsRateSnapshot : null;
  }
  const rawWallet = Array.isArray(x.technicianWalletTransactions) ? x.technicianWalletTransactions : [];
  result.technicianWalletTransactions.forEach((row, i) => { row.direction = dir(raw(rawWallet[i]).direction); });
  const rawRefunds = Array.isArray(raw(x.refunds).customerWalletTransactions) ? raw(x.refunds).customerWalletTransactions as unknown[] : [];
  result.refunds.customerWalletTransactions.forEach((row, i) => { row.warrantyClaimId = text(raw(rawRefunds[i]).warrantyClaimId); });
  const kinds = ['handover_advance', 'handover_refund', 'replacement_payout', 'replacement_visit', 'unfixed_charge', 'parts_charge'];
  const claims = Array.isArray(raw(x.warranty).claims) ? raw(x.warranty).claims as unknown[] : [];
  result.warranty = { claims: claims.map(c => {
    const k = raw(c);
    return {
      id: text(k.id) ?? '', status: text(k.status), handoverCount: amount(k.handoverCount), refundAmount: amount(k.refundAmount),
      handovers: (Array.isArray(k.handovers) ? k.handovers : []).map(h => { const o = raw(h); return { sequence: amount(o.sequence), advanceAmount: amount(o.advanceAmount), charged: o.charged === true, refundedAt: text(o.refundedAt), platformCoveredAmount: amount(o.platformCoveredAmount) }; }),
      walletTransactions: (Array.isArray(k.walletTransactions) ? k.walletTransactions : []).map(t => { const o = raw(t); return { id: text(o.id) ?? '', kind: kinds.includes(String(o.kind)) ? o.kind as FinanceTraceWarrantyKind : null, direction: dir(o.direction), amount: amount(o.amount), createdAt: text(o.createdAt) }; }),
    };
  }).filter(c => c.id) };
  result.parts = (Array.isArray(x.parts) ? x.parts : []).map(p => { const o = raw(p); return { id: text(o.id) ?? '', name: text(o.name) ?? '', status: text(o.status), referencePriceVnd: amount(o.referencePriceVnd), billed: o.billed === true, warrantyClaimId: text(o.warrantyClaimId), warrantyDays: typeof o.warrantyDays === 'number' && o.warrantyDays >= 0 ? o.warrantyDays : null }; }).filter(p => p.id);
  const g = raw(x.guarantee);
  const guaranteeRead = availability.guaranteeAvailable !== false;
  const time = (value: unknown): string | null => (Number.isFinite(Date.parse(text(value) ?? '')) ? text(value) : null);
  const entryKinds = ['HOLD', 'RELEASE', 'APPLY', 'COMPENSATION'];
  if (guaranteeRead && x.guarantee === null) result.guarantee = null;
  else if (guaranteeRead && text(g.id)) result.guarantee = {
    id: text(g.id)!, scope: g.scope === 'VISIT_GROUP' ? 'VISIT_GROUP' : 'BOOKING', status: text(g.status), amountVnd: amount(g.amountVnd), heldAt: time(g.heldAt), settledAt: time(g.settledAt),
    releasedVnd: amount(g.releasedVnd), appliedVnd: amount(g.appliedVnd), appliedToOrderVnd: amount(g.appliedToOrderVnd), retainedVnd: amount(g.retainedVnd), technicianShareVnd: amount(g.technicianShareVnd), platformShareVnd: amount(g.platformShareVnd),
    technicianShareBps: amount(g.technicianShareBps), reasonText: text(g.reasonText), supportCaseId: text(g.supportCaseId),
    ledger: (Array.isArray(g.ledger) ? g.ledger : []).map(raw).filter(e => text(e.id) && entryKinds.includes(String(e.kind)) && (e.side === 'CUSTOMER' || e.side === 'TECHNICIAN')).map(e => ({
      id: text(e.id)!, side: e.side as FinanceTraceGuaranteeEntry['side'], kind: e.kind as FinanceTraceGuaranteeEntry['kind'], amountVnd: amount(e.amountVnd), createdAt: time(e.createdAt) })),
  };
  return result;
}

export const smFinanceTraceApi = {
  async get(orderId: string, scope: StaffKycRequestScope, includeSupport: boolean): Promise<FinanceTrace> {
    if (!UUID.test(orderId) || !scope.accessToken) throw new Error('Đơn sửa chữa hoặc phiên nhân viên không hợp lệ.');
    const response = await apiClient.get<unknown>(`/service-orders/${encodeURIComponent(orderId)}/finance-trace`, staffKycRequestConfig(scope));
    const envelope = object(response.data, 'envelope');
    return normalizeFinanceTrace(envelope.data, orderId, includeSupport);
  },
};
