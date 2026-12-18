import { randomUUID, createHash } from "node:crypto";
import { open, lstat } from "node:fs/promises";
import { basename } from "node:path/posix";
import {
  CHUNK,
  terminal,
  join,
  type Job,
  type Loc,
  type Order,
  type action,
} from "../shared/model";
import type { z } from "zod";
import { check, err, Files, segment } from "./files";
import { Monitor, direct } from "./network";
export type Call = (
  peer: string,
  method: string,
  path: string,
  payload?: unknown,
  headers?: Record<string, string>,
  signal?: AbortSignal,
) => Promise<{
  body: any;
  headers: Record<string, string | string[] | undefined>;
}>;
export class Queue {
  running = new Map<
    string,
    { abort: AbortController; promise: Promise<void> }
  >();
  lastWake = new Map<string, number>();
  stopped = false;
  private connecting = new Set<string>();
  private waiting = new Map<string, Job>();
  constructor(
    public files: Files,
    public mon: Monitor,
    public call: Call,
    public notify: (j: Job) => Promise<void>,
  ) {}
  get db() {
    return this.files.db;
  }
  jobs() {
    return this.db.all<Job>("job:").sort((a, b) => a.created - b.created);
  }
  private index(j: Job) {
    if (j.status === "queued" || j.status === "offline" || j.status === "relay")
      this.waiting.set(j.id, j);
    else this.waiting.delete(j.id);
  }
  save(j: Job) {
    this.db.set("job:" + j.id, j);
    this.index(j);
  }
  recover() {
    for (const j of this.jobs())
      if (j.status === "sending" || j.status === "checking") {
        j.status = "queued";
        j.speed = 0;
        this.save(j);
      } else this.index(j);
  }
  async enqueue(
    o: Order,
    controller?: string,
    tracked = false,
    signal?: AbortSignal,
  ) {
    check(o.to !== this.mon.self.id, "请选择不同的两台设备");
    this.mon.computer(o.to);
    const batchId = tracked ? randomUUID() : undefined;
    const jobs: Job[] = [];
    const add = async (src: Loc, dest: Loc) => {
      signal?.throwIfAborted();
      const p = await this.files.resolve(src);
      const st = await lstat(p);
      check(st.isFile() || st.isDirectory(), "不支持的文件");
      const name = basename(src.path);
      segment(name);
      const target = join(dest, name);
      jobs.push({
        batchId,
        controller,
        id: randomUUID(),
        created: Date.now(),
        src,
        dest: target,
        from: this.mon.self.id,
        to: o.to,
        dir: st.isDirectory(),
        size: st.isDirectory() ? 0 : st.size,
        mtime: st.mtimeMs,
        offset: 0,
        status: "queued",
        conflict: o.conflict,
        speed: 0,
        allow: false,
      });
      if (st.isDirectory())
        for (const e of await this.files.entries(src))
          await add(join(src, e.name), target);
    };
    for (const src of o.items) await add(src, o.dest);
    signal?.throwIfAborted();
    this.db.db.exec("BEGIN");
    try {
      for (const j of jobs) this.db.set("job:" + j.id, j);
      this.db.db.exec("COMMIT");
    } catch (e) {
      this.db.db.exec("ROLLBACK");
      throw e;
    }
    for (const j of jobs) this.index(j);
    this.schedule();
    return tracked ? { batchId, count: jobs.length } : jobs.length;
  }
  async change(id: string, what: z.infer<typeof action>) {
    const j = this.db.get<Job>("job:" + id);
    check(j && !terminal(j.status), "任务已结束");
    check(j.status !== "checking", "正在校验提交，请等待完成");
    if (what === "relay") j.allow = true;
    j.status =
      what === "pause" ? "paused" : what === "cancel" ? "cancelled" : "queued";
    delete j.error;
    j.speed = 0;
    this.save(j);
    const active = this.running.get(id);
    if (active) {
      active.abort.abort();
      await active.promise;
    }
    if (what === "cancel" && !j.dir && (j.offset > 0 || active)) {
      try {
        await this.call(j.to, "DELETE", "/files/" + id);
      } catch (e) {
        j.error = "接收端临时文件未清理：" + err(e);
        this.save(j);
      }
    }
    this.schedule();
  }
  async poll() {
    const targets = new Map<string, number>();
    for (const j of this.jobs()) {
      if (["sending", "queued", "relay", "offline"].includes(j.status)) {
        const n = j.status === "relay" || j.status === "offline" ? 30000 : 5000;
        targets.set(j.to, Math.min(n, targets.get(j.to) ?? Infinity));
      }
    }
    await Promise.all(
      [...targets].map(async ([id, ms]) => {
        await this.mon.probe(id, ms);
        const offline = this.mon.route(id).kind === "offline";
        if (offline || this.mon.blocked(id)) {
          for (const j of this.jobs())
            if (
              j.to === id &&
              j.status === "sending" &&
              (offline || (!j.allow && !this.connecting.has(j.id)))
            ) {
              j.status = offline ? "offline" : "relay";
              j.speed = 0;
              this.save(j);
              this.running.get(j.id)?.abort.abort();
            }
        }
      }),
    );
    this.schedule();
  }
  schedule() {
    if (this.stopped) return;
    for (const j of this.waiting.values()) {
      if (this.running.size >= 2) return;
      if (this.running.has(j.id)) continue;
      if (
        j.status === "offline" &&
        Date.now() - (this.lastWake.get(j.id) ?? 0) < 30000
      )
        continue;
      const r = this.mon.route(j.to);
      if (j.status === "relay" && !j.allow && !direct(r)) continue;
      if (r.kind === "offline") {
        if (j.status !== "offline") {
          j.status = "offline";
          this.save(j);
        }
        continue;
      }
      this.lastWake.delete(j.id);
      const abort = new AbortController();
      const promise = this.run(j, abort.signal).finally(() => {
        this.connecting.delete(j.id);
        this.running.delete(j.id);
        this.schedule();
      });
      this.running.set(j.id, { abort, promise });
    }
  }
  async run(j: Job, signal: AbortSignal) {
    const post = async (path: string, data: unknown) =>
      (await this.call(j.to, "POST", path, data, {}, signal)).body;
    const file = "/files/" + j.id;
    try {
      j.status = "sending";
      j.speed = 0;
      delete j.error;
      this.save(j);
      if (!j.allow && !direct(this.mon.route(j.to))) {
        this.connecting.add(j.id);
        const started = Date.now();
        while (!direct(this.mon.route(j.to)) && Date.now() - started < 10000) {
          if (signal.aborted) return;
          await this.mon.probe(j.to, 800);
          if (!direct(this.mon.route(j.to)))
            await new Promise((r) => setTimeout(r, 1000));
        }
        if (signal.aborted) return;
        this.connecting.delete(j.id);
        if (!direct(this.mon.route(j.to))) {
          j.status =
            this.mon.route(j.to).kind === "offline" ? "offline" : "relay";
          this.save(j);
          return;
        }
      }
      const p = await this.files.resolve(j.src);
      if (j.dir) {
        await post("/mkdir", j.dest);
        if (signal.aborted) return;
        j.status = "done";
        this.save(j);
        return;
      }
      const fd = await open(p, "r");
      try {
        const unchanged = async () => {
          const s = await fd.stat();
          const current = await lstat(await this.files.resolve(j.src));
          check(
            s.isFile() &&
              s.size === j.size &&
              s.mtimeMs === j.mtime &&
              current.ino === s.ino &&
              current.dev === s.dev,
            "源文件已变更，请重新选择文件",
          );
        };
        await unchanged();
        const meta = {
          id: j.id,
          size: j.size,
          dest: j.dest,
          mtime: j.mtime,
          conflict: j.conflict,
        };
        const beg = await this.call(
          j.to,
          "POST",
          "/files",
          undefined,
          {
            "Tus-Resumable": "1.0.0",
            "Upload-Length": String(j.size),
            "Upload-Metadata":
              "transfer " +
              Buffer.from(JSON.stringify(meta)).toString("base64"),
          },
          signal,
        );
        if (signal.aborted) return;
        if (beg.body.skip) {
          j.status = "skipped";
          this.save(j);
          return;
        }
        const head = await this.call(
          j.to,
          "HEAD",
          file,
          undefined,
          { "Tus-Resumable": "1.0.0" },
          signal,
        );
        if (signal.aborted) return;
        j.offset = Number(head.headers["upload-offset"]);
        check(
          Number.isSafeInteger(j.offset) && j.offset >= 0 && j.offset <= j.size,
          "接收偏移无效",
        );
        this.save(j);
        const sha = createHash("sha256");
        const buf = Buffer.allocUnsafe(Math.min(CHUNK, j.size));
        let pos = 0,
          stamp = performance.now();
        while (pos < j.size) {
          if (signal.aborted) return;
          const prefix = pos < j.offset;
          const n = Math.min(CHUNK, (prefix ? j.offset : j.size) - pos);
          let read = 0;
          while (read < n) {
            const r = await fd.read(buf, read, n - read, pos + read);
            check(r.bytesRead, "源文件缩短");
            read += r.bytesRead;
          }
          const chunk = buf.subarray(0, n);
          sha.update(chunk);
          pos += n;
          if (prefix) {
            stamp = performance.now();
            continue;
          }
          await unchanged();
          const ack = await this.call(
            j.to,
            "PATCH",
            file,
            chunk,
            {
              "Content-Type": "application/offset+octet-stream",
              "Tus-Resumable": "1.0.0",
              "Upload-Offset": String(j.offset),
            },
            signal,
          );
          if (signal.aborted) return;
          check(
            Number(ack.headers["upload-offset"]) === pos,
            "接收端未确认分块",
          );
          j.offset = pos;
          const now = performance.now(),
            rate = (n * 1000) / (now - stamp);
          j.speed = j.speed ? j.speed * 0.6 + rate * 0.4 : rate;
          stamp = now;
          this.save(j);
        }
        await unchanged();
        if (signal.aborted) return;
        j.status = "checking";
        j.speed = 0;
        this.save(j);
        const hash = sha.digest("hex");
        const done = await post(file + "/commit", { sha: hash });
        if (signal.aborted) return;
        if (done.skip) j.status = "skipped";
        else {
          check(done.sha === hash, "双方 SHA-256 不一致");
          j.status = "done";
          j.sha = hash;
          j.result = done.final;
        }
        this.save(j);
      } finally {
        await fd.close();
      }
    } catch (e) {
      if (signal.aborted) return;
      j.error = err(e);
      j.speed = 0;
      const code = (e as NodeJS.ErrnoException).code;
      j.status =
        code &&
        [
          "ECONNREFUSED",
          "ECONNRESET",
          "EHOSTUNREACH",
          "ETIMEDOUT",
          "EPIPE",
          "ENETUNREACH",
          "ENETDOWN",
          "EADDRNOTAVAIL",
          "EHOSTDOWN",
        ].includes(code)
          ? "offline"
          : "failed";
      if (j.status === "offline") this.lastWake.set(j.id, Date.now());
      this.save(j);
    }
    if (j.status === "done" || j.status === "failed") {
      try {
        await this.notify(j);
      } catch (e) {
        console.error("Paseo notification", e);
      }
    }
  }
  async stop() {
    this.stopped = true;
    for (const a of this.running.values()) a.abort.abort();
    await Promise.all([...this.running.values()].map((a) => a.promise));
  }
}
