/**
 * The process's own `fetch`, as it was before any test file ran: preloaded first (`bunfig.toml`), so no file can have
 * changed it yet. The network guard (`no-network.ts`) holds each file that uses it to leaving `fetch` as this.
 */
export const STARTUP_FETCH: typeof fetch = globalThis.fetch;
