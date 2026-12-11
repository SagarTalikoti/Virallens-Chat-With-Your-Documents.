import { EventEmitter } from "node:events";
import pino from "pino";
import { describe, expect, it, vi } from "vitest";
import { ProcessSupervisor, type SupervisedChildProcess } from "./supervisor.js";

class MockChildProcess extends EventEmitter implements SupervisedChildProcess {
  public killed = false;
  public readonly sentMessages: unknown[] = [];
  public readonly receivedSignals: Array<NodeJS.Signals | number | undefined> = [];

  constructor(public readonly pid: number) {
    super();
  }

  kill(signal?: NodeJS.Signals | number): boolean {
    this.killed = true;
    this.receivedSignals.push(signal);
    queueMicrotask(() => {
      this.emit("exit", 0, typeof signal === "string" ? signal : null);
    });
    return true;
  }

  send(message: unknown): boolean {
    this.sentMessages.push(message);
    return true;
  }
}

describe("ProcessSupervisor (Render combined API + Worker)", () => {
  const logger = pino({ level: "silent" });

  it("starts singleton API and worker with heap limits, prevents duplicate starts, and forwards wake IPC", async () => {
    const spawned: Array<{
      args: string[];
      env: NodeJS.ProcessEnv | undefined;
      child: MockChildProcess;
    }> = [];
    let nextPid = 100;

    const supervisor = new ProcessSupervisor({
      apiScriptPath: "apps/api/dist/server.js",
      workerScriptPath: "apps/api/dist/worker.js",
      apiExecArgv: ["--max-old-space-size=160"],
      workerExecArgv: ["--max-old-space-size=220"],
      logger,
      spawnFn: (_cmd, args, opts) => {
        const child = new MockChildProcess(++nextPid);
        spawned.push({ args, env: opts.env, child });
        return child;
      },
    });

    supervisor.start();

    expect(spawned).toHaveLength(2);
    expect(spawned[0]!.args).toEqual(["--max-old-space-size=160", "apps/api/dist/server.js"]);
    expect(spawned[1]!.args).toEqual(["--max-old-space-size=220", "apps/api/dist/worker.js"]);
    expect(spawned[0]!.env?.VIRALLENS_SUPERVISED).toBe("1");
    expect(spawned[1]!.env?.VIRALLENS_SUPERVISED).toBe("1");
    expect(() => supervisor.start()).toThrow(/duplicate worker start prevented/);

    // API notifies parent when upload/replace/delete enqueues work -> parent wakes worker
    spawned[0]!.child.emit("message", { type: "job_enqueued" });
    expect(spawned[1]!.child.sentMessages).toEqual([{ type: "wake" }]);

    const code = await supervisor.stop("SIGTERM");
    expect(code).toBe(0);
    expect(spawned[0]!.child.receivedSignals).toEqual(["SIGTERM"]);
    expect(spawned[1]!.child.receivedSignals).toEqual(["SIGTERM"]);
    expect(supervisor.getStatus().running).toBe(false);
  });

  it("restarts crashed/OOM worker with backoff and aborts container if restart budget exhausted", async () => {
    vi.useFakeTimers();
    try {
      const children: MockChildProcess[] = [];
      let pid = 200;
      const onFatalExit = vi.fn();

      const supervisor = new ProcessSupervisor({
        apiScriptPath: "server.js",
        workerScriptPath: "worker.js",
        logger,
        workerRestartBaseMs: 50,
        workerRestartMaxMs: 200,
        maxWorkerRestarts: 2,
        workerRestartWindowMs: 60_000,
        onFatalExit,
        spawnFn: () => {
          const child = new MockChildProcess(++pid);
          children.push(child);
          return child;
        },
      });

      supervisor.start();
      expect(children).toHaveLength(2);

      // Simulate OOM SIGKILL (#1)
      children[1]!.emit("exit", 137, "SIGKILL");
      await vi.advanceTimersByTimeAsync(60);
      expect(children).toHaveLength(3);

      // Simulate second crash (#2)
      children[2]!.emit("exit", 137, "SIGKILL");
      await vi.advanceTimersByTimeAsync(110);
      expect(children).toHaveLength(4);

      // Third crash exceeds maxWorkerRestarts=2 -> fatal exit and stops API cleanly
      children[3]!.emit("exit", 1, null);
      await vi.advanceTimersByTimeAsync(20);
      expect(children[0]!.killed).toBe(true);
      expect(onFatalExit).toHaveBeenCalledWith(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shuts down worker and triggers fatal exit if API process crashes unexpectedly", async () => {
    const children: MockChildProcess[] = [];
    let pid = 300;
    const onFatalExit = vi.fn();

    const supervisor = new ProcessSupervisor({
      apiScriptPath: "server.js",
      workerScriptPath: "worker.js",
      logger,
      onFatalExit,
      spawnFn: () => {
        const child = new MockChildProcess(++pid);
        children.push(child);
        return child;
      },
    });

    supervisor.start();
    children[0]!.emit("exit", 1, null);

    await new Promise((r) => setTimeout(r, 20));
    expect(children[1]!.receivedSignals).toEqual(["SIGTERM"]);
    expect(onFatalExit).toHaveBeenCalledWith(1);
  });
});
