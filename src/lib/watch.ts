/** A value one loop sets and others may wait on: how far learning has got, the summaries made so far. */
export class Watch<T> {
  #value: T;
  #waiters = new Set<() => void>();

  constructor(value: T) {
    this.#value = value;
  }

  get(): T {
    return this.#value;
  }

  set(value: T): void {
    this.#value = value;
    for (const wake of this.#waiters) {
      wake();
    }
  }

  /** Resolves with the value once `holds` is true of it; rejects once the stop fires. */
  async until(holds: (value: T) => boolean, stop: AbortSignal): Promise<T> {
    while (!holds(this.#value)) {
      stop.throwIfAborted();
      const { promise, resolve } = Promise.withResolvers<void>();
      const onStop = () => resolve();
      this.#waiters.add(resolve);
      stop.addEventListener("abort", onStop, { once: true });
      await promise;
      this.#waiters.delete(resolve);
      stop.removeEventListener("abort", onStop);
    }
    return this.#value;
  }
}
