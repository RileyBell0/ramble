/** One way for a loop to hear from another: anyone holding it may send; its loop takes. */
export class Channel<T> {
  #waiting: T[] = [];
  #wake: (() => void) | undefined;
  #sent: ((item: T) => void) | undefined;
  #wakes: (item: T) => boolean;
  // what a step under way has taken and not yet kept, for the save made as the run goes (a message taken
  // is in neither the inbox nor its loop's state until the step that took it ends)
  #inHand: T[] = [];

  /**
   * `sent`, where given, is told of each item as it is sent, before its loop can take it; `waiting`, what was waiting
   * when the run last stopped (carried on: its senders were told then). `wakes`: whether an item is one to wake for; one
   * that is not is taken with the next that is.
   */
  constructor(sent?: (item: T) => void, waiting: readonly T[] = [], wakes: (item: T) => boolean = () => true) {
    this.#wakes = wakes;
    this.#sent = sent;
    this.#waiting = [...waiting];
  }

  send(item: T): void {
    this.#sent?.(item);
    this.#waiting.push(item);
    if (this.#wakes(item)) {
      this.#wake?.();
    }
  }

  /** Is anything waiting that is to wake for? */
  has(): boolean {
    return this.#waiting.some(this.#wakes);
  }

  /** Everything waiting, in the order it came, at once; often nothing. */
  take(): T[] {
    const taken = this.#waiting;
    this.#waiting = [];
    // (a step takes once, at its start: the last take is what one under way holds)
    this.#inHand = taken;
    return taken;
  }

  /** Items taken and not kept (the step that took them stopped part-way) waiting again, first, as they were. */
  putBack(items: readonly T[]): void {
    this.#waiting = [...items, ...this.#waiting];
    this.#inHand = [];
  }

  /** What was taken is kept: the step that took it has ended. */
  kept(): void {
    this.#inHand = [];
  }

  /** What waits, not yet taken. */
  waiting(): readonly T[] {
    return this.#waiting;
  }

  /** What a save counts as waiting: what a step under way has taken (made again on carrying on), then what waits. */
  held(): T[] {
    return [...this.#inHand, ...this.#waiting];
  }

  /** Resolves once something is waiting that is to wake for, or the stop fires. Takes nothing. */
  async arrival(stop: AbortSignal): Promise<void> {
    if (this.has() || stop.aborted) {
      return;
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#wake = resolve;
    // (its listener taken off when the wait ends, so waits do not gather them on the one stop)
    const stopped = (): void => resolve();
    stop.addEventListener("abort", stopped, { once: true });
    await promise;
    stop.removeEventListener("abort", stopped);
    this.#wake = undefined;
  }
}
