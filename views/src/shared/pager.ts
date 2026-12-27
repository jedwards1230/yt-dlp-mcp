/** @file The buttons under a list too long to show at once. */

/** The buttons for a page (counted from 0): undefined where there is nowhere to go. */
export function pager(page: number, total: number, size: number): { back?: string; next?: string } {
  const left = total - (page + 1) * size;
  return {
    back: page === 0 ? undefined : page === 1 ? `First ${size}` : `Previous ${size}`,
    next: left > 0 ? `Next ${Math.min(left, size)}` : undefined,
  };
}
