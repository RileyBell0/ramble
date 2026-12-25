import { expect, test } from "bun:test";
import { retryAfter } from "../../src/driver/driver.ts";

test("a busy answer's own wait is read: milliseconds, seconds or a date; none where it asks for none", () => {
  const now = Date.parse("2026-01-01T04:00:00Z");
  expect(retryAfter(new Headers({ "retry-after-ms": "1500" }), now)).toBe(1.5);
  expect(retryAfter(new Headers({ "retry-after": "30" }), now)).toBe(30);
  expect(retryAfter(new Headers({ "retry-after": "Thu, 01 Jan 2026 04:00:45 GMT" }), now)).toBe(45);
  expect(retryAfter(new Headers(), now)).toBeNull();
});
