/**
 * Runs at most `size` jobs at once and queues the rest. A queued job whose
 * `wanted` says no when its turn comes is dropped: `run` resolves to undefined.
 *
 * The server runs only a few yt-dlp processes at a time for everyone, the
 * model's own calls included, so an app must not fill every slot.
 */
export function createQueue(size: number): <T>(job: () => Promise<T>, wanted: () => boolean) => Promise<T | undefined> {
  let free = size;
  const waiting: (() => void)[] = [];
  return async (job, wanted) => {
    if (free > 0) free -= 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return wanted() ? await job() : undefined;
    } finally {
      // Hand the slot straight to the next in line, so nobody can take it in between.
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  };
}
