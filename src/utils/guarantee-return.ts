/**
 * The wallet top-up of a guarantee opens in its own tab, so the booking form is never lost.
 * The new tab gets a copy of sessionStorage: the wallet page there offers the way back.
 * Only a path inside the customer app is ever kept or followed.
 */
const KEY = 'fixhome.guaranteeReturn';
const safe = (path: unknown): path is string => typeof path === 'string' && /^\/app(\/|\?|$)/.test(path) && !path.includes('//') && !path.includes('\\');

export function rememberGuaranteeReturn(path: string): void {
  try {
    if (safe(path)) window.sessionStorage.setItem(KEY, path);
  } catch { /* storage may be off: the wallet page simply shows no way back */ }
}

export function guaranteeReturnPath(): string | null {
  try {
    const path = window.sessionStorage.getItem(KEY);
    return safe(path) ? path : null;
  } catch {
    return null;
  }
}

export function forgetGuaranteeReturn(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch { /* nothing kept */ }
}
