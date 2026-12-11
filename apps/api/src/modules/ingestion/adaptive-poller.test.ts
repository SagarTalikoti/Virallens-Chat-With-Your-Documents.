import { describe, expect, it, vi } from "vitest";
import { AdaptivePoller } from "./adaptive-poller.js";

describe("AdaptivePoller", () => {
  it("backs off exponentially when idle, resets on work, and wakes immediately on demand", async () => {
    vi.useFakeTimers();
    try {
      let hasWork = false;
      const pollCalls: number[] = [];

      const poller = new AdaptivePoller({
        baseIntervalMs: 100,
        maxIntervalMs: 800,
        concurrency: 1,
        onPoll: () => {
          pollCalls.push(Date.now());
          if (hasWork) {
            hasWork = false;
            return Promise.resolve(true);
          }
          return Promise.resolve(false);
        },
      });

      poller.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(pollCalls).toHaveLength(1);
      // After 1st empty pass, scheduled at 100ms and next delay doubled to 200ms
      expect(poller.getCurrentDelayMs()).toBe(200);

      await vi.advanceTimersByTimeAsync(100);
      expect(pollCalls).toHaveLength(2);
      expect(poller.getCurrentDelayMs()).toBe(400);

      await vi.advanceTimersByTimeAsync(200);
      expect(pollCalls).toHaveLength(3);
      expect(poller.getCurrentDelayMs()).toBe(800);

      // Wake during 400ms wait -> resets backoff and runs immediately
      hasWork = true;
      poller.wake();
      await vi.advanceTimersByTimeAsync(0);
      expect(pollCalls.length).toBeGreaterThanOrEqual(4);
      expect(poller.getCurrentDelayMs()).toBe(100);

      await poller.stop();
      expect(poller.isRunning()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
