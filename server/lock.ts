/**
 * Async FIFO mutex emulating Google Apps Script LockService.getScriptLock().
 * Ensures concurrent financial mutations cannot corrupt running balances or
 * create duplicate transaction numbers.
 */
class LedgerMutex {
  private locked = false;
  private waitQueue: Array<() => void> = [];

  async runExclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (!this.locked) {
      this.locked = true;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.waitQueue.push(resolve);
    });
  }

  private release(): void {
    const next = this.waitQueue.shift();
    if (next) {
      next();
    } else {
      this.locked = false;
    }
  }
}

export const ledgerLock = new LedgerMutex();
