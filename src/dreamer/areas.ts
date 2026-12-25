/** The curator's area (`curator/area.ts`), made in a thread of its own (`area-worker.ts`). */

import type { Area, AreaFrom } from "../curator/area.ts";
import type { Store } from "../store/store.ts";
import type { Asked } from "./area-worker.ts";

/** The area from here, from the store as it stands. */
export async function areaMade(db: Store, from: AreaFrom, stop: AbortSignal): Promise<Area> {
  stop.throwIfAborted();
  const worker = new Worker(new URL("./area-worker.ts", import.meta.url).href);
  const { promise, resolve, reject } = Promise.withResolvers<Area>();
  const stopped = (): void => reject(stop.reason);
  stop.addEventListener("abort", stopped, { once: true });
  worker.onmessage = ({ data }: MessageEvent<Area>) => resolve(data);
  worker.onerror = (event) => reject(new Error(`the area's thread failed: ${event.message}`));
  worker.postMessage({ path: db.filename, from } satisfies Asked);
  try {
    return await promise;
  } finally {
    stop.removeEventListener("abort", stopped);
    worker.terminate();
  }
}
