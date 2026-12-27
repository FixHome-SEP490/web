// SM-07: the cooperation state and the deposit state of a technician's wallet are two things. A technician who stopped
// cooperating takes no job whatever the balance, so the deposit is never mentioned to them and no screen asks for a top-up.
import type { WalletSummary } from '../api/wallet.api';

export type WalletJobState = 'exited' | 'eligible' | 'below';

/** `cooperationExited`: the separate cooperation read, for a server whose wallet does not carry the state yet. */
export function walletJobState(
  wallet: Pick<WalletSummary, 'eligibleForJobs' | 'cooperationState'>, cooperationExited = false,
): WalletJobState {
  if (wallet.cooperationState === 'EXITED' || (!wallet.cooperationState && cooperationExited)) return 'exited';
  return wallet.eligibleForJobs ? 'eligible' : 'below';
}

/** What is kept back out of the available balance; never negative. */
export function walletRetained(wallet: Pick<WalletSummary, 'availableBalance' | 'withdrawableBalance' | 'retainedBalance'>): number {
  const value = wallet.retainedBalance ?? wallet.availableBalance - wallet.withdrawableBalance;
  return Number.isFinite(value) && wallet.availableBalance > 0 ? Math.max(value, 0) : 0;
}

/** Where the technician sees what is still open. */
export const OBLIGATIONS_ANCHOR = 'nghia-vu';
export const OBLIGATIONS_PATH = `/tech/cooperation#${OBLIGATIONS_ANCHOR}`;
