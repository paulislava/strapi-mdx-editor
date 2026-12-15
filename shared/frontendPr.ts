export const PR_NUMBER_PLACEHOLDER = '{pr}';

export function isFrontendPrNumber(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9][0-9]{0,9}$/.test(value);
}
