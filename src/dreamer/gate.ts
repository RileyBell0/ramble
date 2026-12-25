/**
 * The gate a dreamer's look writes through. A look runs beside the work and may begin at any time, but while the thinker
 * waits at a cut, with what leaves chosen and its view not yet made, a look's write waits, so that the store does not
 * change under the view being drawn from it. The gate is open while the thinker itself waits for a look to end, or that
 * look could never finish.
 */

import { Watch } from "../lib/watch.ts";

type Standing = Readonly<{ atCut: boolean; onLook: boolean }>;

const open = (now: Standing): boolean => !now.atCut || now.onLook;

export class LookGate {
  readonly #now: Watch<Standing>;

  constructor(atCut: boolean) {
    this.#now = new Watch({ atCut, onLook: false });
  }

  /** whether the thinker waits at a cut now */
  saw(atCut: boolean): void {
    if (this.#now.get().atCut !== atCut) {
      this.#now.set({ ...this.#now.get(), atCut });
    }
  }

  /** `write`, once the gate is open */
  async through<T>(write: () => T, stop: AbortSignal): Promise<T> {
    for (;;) {
      stop.throwIfAborted();
      if (open(this.#now.get())) {
        return write();
      }
      await this.#now.until(open, stop);
    }
  }

  /** the gate held open while the thinker waits for a look */
  async openWhile<T>(wait: () => Promise<T>): Promise<T> {
    this.#now.set({ ...this.#now.get(), onLook: true });
    try {
      return await wait();
    } finally {
      this.#now.set({ ...this.#now.get(), onLook: false });
    }
  }
}
