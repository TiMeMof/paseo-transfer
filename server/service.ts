import * as http from "node:http";
import { once } from "node:events";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";
import {
  command,
  defaults,
  loc,
  meta,
  CHUNK,
  type Job,
  type Command,
  type Dashboard,
  type Preferences,
} from "../shared/model";
import { DB, Files, check, err, stat } from "./files";
import { createHash } from "node:crypto";
import { Monitor, type Network, direct } from "./network";
import { Receiver } from "./receiver";
import { Queue, type Call } from "./queue";
import { request, type Req, type Res, reply, json, download } from "./http";
import { Passes, scope } from "./mobile";
import { page, script } from "./site";

export class Service {
  files: Files;
  mon: Monitor;
  rx: Receiver;
  queue: Queue;
  passes = new Passes();
  server?: http.Server;
  private timer?: ReturnType<typeof setInterval>;
  private ticking?: Promise<void>;
  private requests = new Set<Promise<void>>();
  private agent = new http.Agent({ keepAlive: true });
  private sockets = new WeakMap<Req["socket"], Promise<string>>();
  private closing = false;
  issue = "";
  listen = "";
  constructor(
    dir: string,
    net: Network,
    notify: (j: Job) => Promise<void>,
    readonly port = 24821,
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.files = new Files(
      new DB(join(dir, "transfer.sqlite")),
      realpathSync(dir),
    );
    this.mon = new Monitor(net, (id) => !!this.db.get("blocked:" + id));
    this.rx = new Receiver(this.files);
    this.queue = new Queue(this.files, this.mon, this.call, notify);
  }
  get db() {
    return this.files.db;
  }
  get preferences(): Preferences {
    return { ...defaults, ...this.db.get<Preferences>("preferences") };
  }
  call: Call = async (id, method, path, data, headers, signal) => {
    const p = this.mon.computer(id);
    return request(
      p.ip,
      this.mon.self.ip,
      this.port,
      method,
      path,
      data,
      { ...headers, "X-Transfer-Target": id },
      signal,
      this.agent,
    );
  };
  private unbind() {
    this.listen = "";
    if (this.server) {
      this.server.close();
      this.server.closeAllConnections();
      this.server = undefined;
    }
  }
  async bind(ip: string) {
    this.unbind();
    const server = http.createServer((req, res) => {
      const work = this.route(req, res)
        .catch((e: unknown) => {
          if (res.headersSent) {
            res.destroy(e as Error);
            return;
          }
          const msg = err(e);
          const status =
            msg === "未授权"
              ? 403
              : msg.includes("偏移")
                ? 409
                : msg.includes("磁盘")
                  ? 507
                  : 400;
          reply(res, { error: msg }, status);
        })
        .finally(() => this.requests.delete(work));
      this.requests.add(work);
    });
    server.requestTimeout = 0;
    server.setTimeout(3600000);
    server.headersTimeout = 15000;
    server.listen(this.port, ip);
    await once(server, "listening");
    this.server = server;
    this.listen = ip + ":" + this.port;
    server.on("error", (e) => {
      this.issue = e.message;
      this.unbind();
    });
  }
  async tick() {
    if (this.ticking) return this.ticking;
    this.ticking = (async () => {
      try {
        await this.mon.refresh();
        if (this.closing) return;
        const self = this.mon.self;
        if (!self.online) {
          this.unbind();
          throw Error("Tailscale 离线");
        }
        if (this.listen !== self.ip + ":" + this.port) await this.bind(self.ip);
        this.passes.clean();
        await this.queue.poll();
        this.issue = "";
      } catch (e) {
        if (!this.closing) {
          if (this.issue !== err(e)) console.error("Transfer network", e);
          this.issue = err(e);
          if (!this.mon.self?.online || !this.mon.connected) this.unbind();
        }
      }
    })().finally(() => {
      this.ticking = undefined;
    });
    return this.ticking;
  }
  async start() {
    this.queue.recover();
    await this.tick();
    if (!this.closing) this.timer = setInterval(() => void this.tick(), 5000);
  }
  async close() {
    this.closing = true;
    clearInterval(this.timer);
    await this.ticking;
    this.unbind();
    await this.queue.stop();
    this.agent.destroy();
    await Promise.all([...this.requests]);
    this.db.close();
  }
  private async remote(id: string, cmd: Command, signal?: AbortSignal) {
    if (cmd.op !== "jobs" && !(cmd.op === "list" && !cmd.loc))
      return (await this.call(id, "POST", "/control", cmd, {}, signal)).body;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      return (
        await this.call(
          id,
          "POST",
          "/control",
          cmd,
          {},
          signal
            ? AbortSignal.any([controller.signal, signal])
            : controller.signal,
        )
      ).body;
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error as NodeJS.ErrnoException).code === "ECONNREFUSED"
      ) {
        throw new Error(
          "Tailscale 在线，传输服务未响应。请确认对方已启用新版插件并允许 Tailscale 访问 TCP " +
            this.port +
            "。",
          { cause: error },
        );
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
  private async dashboard(): Promise<Dashboard> {
    const devices = [...this.mon.peers.values()].map((p) => ({
      ...p,
      role: this.mon.role(p.id),
      route: this.mon.route(p.id),
    }));
    const me = this.mon.self;
    if (me)
      devices.unshift({
        ...me,
        role: "computer",
        route: { kind: "lan", endpoint: me.ip },
      });
    return {
      self: me?.id ?? "",
      home: this.files.access.home,
      devices,
      listen: this.listen,
      issue: this.issue,
      jobs: this.queue.jobs().reverse(),
      favorites: this.db.all("fav:"),
    };
  }
  async execute(
    c: Command,
    origin?: string,
    signal?: AbortSignal,
  ): Promise<any> {
    signal?.throwIfAborted();
    if (origin) {
      check(
        [
          "list",
          "mkdir",
          "start",
          "action",
          "jobs",
          "link",
          "route",
          "speed",
        ].includes(c.op) &&
          "host" in c &&
          c.host === this.mon.self.id,
        "未授权",
      );
    }
    if ("host" in c && c.host !== this.mon.self.id && c.op !== "favorite")
      return this.remote(c.host, c, signal);
    switch (c.op) {
      case "state":
        return this.dashboard();
      case "preferences": {
        const next = { ...this.preferences, ...c.patch };
        if (c.patch) this.db.set("preferences", next);
        return next;
      }
      case "root":
        return this.files.grant(c.dir, c.writable);
      case "unroot":
        this.db.del("root:" + c.id);
        return true;
      case "favorite": {
        const id = "fav:" + JSON.stringify([c.host, c.loc.root, c.loc.path]);
        if (this.db.get(id)) this.db.del(id);
        else this.db.set(id, { id, host: c.host, loc: c.loc });
        return true;
      }
      case "block":
        this.mon.peer(c.id);
        if (!c.blocked) {
          this.db.del("blocked:" + c.id);
          return true;
        }
        this.db.set("blocked:" + c.id, true);
        this.passes.revoke(c.id);
        for (const j of this.queue.jobs())
          if (
            (j.to === c.id || j.controller === c.id) &&
            ["sending", "queued", "offline", "relay"].includes(j.status)
          )
            await this.queue.change(j.id, "pause");
        return true;
      case "list":
        return this.files.list(c.loc);
      case "mkdir":
        await this.files.mkdir(c.loc);
        return true;
      case "start":
        return this.queue.enqueue(c.order, origin, c.tracked, signal);
      case "jobs":
        return this.queue
          .jobs()
          .filter((j) => !origin || j.to === origin || j.controller === origin)
          .map((j) => ({ ...j, route: this.mon.route(j.to) }));
      case "action": {
        const j = this.db.get<Job>("job:" + c.id);
        check(
          !origin || j?.to === origin || j?.controller === origin,
          "未授权",
        );
        await this.queue.change(c.id, c.action);
        return true;
      }
      case "route":
        this.mon.computer(c.to);
        await this.mon.probe(c.to, this.mon.blocked(c.to) ? 30000 : 5000);
        return this.mon.route(c.to);
      case "speed": {
        this.mon.computer(c.to);
        await this.mon.probe(c.to, 0);
        check(direct(this.mon.route(c.to)), "测速需要直连，请稍后重试");
        const start = performance.now();
        const result = await this.call(
          c.to,
          "POST",
          "/bench",
          Buffer.alloc(CHUNK),
        );
        check(result.body.bytes === CHUNK, "数据不完整");
        return {
          rate: (CHUNK * 1000) / (performance.now() - start),
          route: this.mon.route(c.to),
        };
      }
      case "link": {
        check(
          this.mon.role(c.phone) === "phone",
          "请使用同一 Tailscale 账号下未被屏蔽的手机",
        );
        await this.files.resolve(c.loc, c.mode === "put");
        const ticket = this.passes.ticket(
          c.phone,
          c.loc,
          c.mode,
          c.conflict ?? this.preferences.conflict,
        );
        return "http://" + this.listen + "/#" + ticket;
      }
    }
  }
  private async authenticate(req: Req) {
    const ip = req.socket.remoteAddress!;
    let identity = this.sockets.get(req.socket);
    if (!identity) {
      identity = this.mon.net.who(ip);
      this.sockets.set(req.socket, identity);
    }
    const id = await identity;
    check(this.mon.peers.get(id)?.ip === ip, "未授权");
    return id;
  }
  private async route(req: Req, res: Res) {
    const url = new URL(req.url!, "http://transfer");
    const p = url.pathname,
      m = req.method;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'; form-action 'self'",
    );
    check(
      req.headers.host === this.listen &&
        (!req.headers.origin || req.headers.origin === "http://" + this.listen),
      "未授权",
    );
    const id = await this.authenticate(req);
    const role = this.mon.role(id);
    // Bootstrap a computer which does not have the Transfer plugin yet.
    // Only a locally staged, device-specific archive is eligible.
    if (p === "/Paseo-Windows.zip" && (m === "GET" || m === "HEAD")) {
      check(role === "computer" && !req.headers.origin, "未授权");
      const dir = createHash("sha256").update(id).digest("hex");
      const file = join(
        this.files.privateDir,
        "delivery",
        dir,
        "Paseo-Windows.zip",
      );
      const info = await stat(file);
      check(
        info?.isFile() &&
          info.nlink === 1 &&
          Date.now() < info.mtimeMs + 86400000,
        "未授权",
      );
      return download(req, res, file, async () => {
        check(this.mon.role(id) === "computer", "未授权");
      });
    }
    const mobile = role === "phone";
    check(
      mobile ||
        (role === "computer" &&
          req.headers["x-transfer-target"] === this.mon.self.id &&
          !req.headers.origin),
      "未授权",
    );
    if (mobile && m === "GET" && p === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (mobile && m === "GET" && (p === "/" || p === "/app.js")) {
      res.setHeader(
        "Content-Type",
        p === "/"
          ? "text/html; charset=utf-8"
          : "text/javascript; charset=utf-8",
      );
      res.end(p === "/" ? page : script);
      return;
    }
    if (mobile && p === "/exchange" && m === "POST") {
      const token = req.headers.authorization?.replace(/^Bearer /, "") || "";
      const session = this.passes.exchange(token, id);
      res.setHeader(
        "Set-Cookie",
        "pt=" + session + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200",
      );
      return reply(res);
    }
    const sid = req.headers.cookie?.match(/(?:^|; )pt=([a-zA-Z0-9_-]+)/)?.[1];
    const grant = mobile && sid ? this.passes.sessions.get(sid) : undefined;
    const valid = () =>
      this.mon.role(id) === role &&
      (role === "computer" ||
        (!!grant &&
          !!sid &&
          this.passes.sessions.get(sid) === grant &&
          grant.owner === id &&
          grant.expires > Date.now()));
    check(valid(), "未授权");
    if (grant) {
      check(
        m === "GET" || m === "HEAD" || req.headers["x-transfer"] === "1",
        "未授权",
      );
      if (p === "/session" && m === "GET") {
        await this.mon.probe(id);
        return reply(res, {
          mode: grant.mode,
          conflict: grant.conflict,
          loc: grant.loc,
          route: this.mon.route(id),
          allow: grant.allow,
          blocked: this.mon.blocked(id),
        });
      }
      if (p === "/relay" && m === "POST") {
        grant.allow = true;
        return reply(res);
      }
      if (
        p === "/download" &&
        grant.mode === "get" &&
        (m === "GET" || m === "HEAD")
      ) {
        const file = await this.files.resolve(grant.loc);
        return download(req, res, file, async () => {
          check(valid(), "未授权");
          if (!grant.allow && this.mon.blocked(id)) throw Error("中继暂停");
        });
      }
      check(grant.mode === "put" && p.startsWith("/files"), "未授权");
      if (!grant.allow && this.mon.blocked(id) && m === "PATCH")
        return reply(res, { error: "中继暂停" }, 423);
    } else {
      if (p === "/control" && m === "POST")
        return reply(
          res,
          await this.execute(command.parse(await json(req)), id),
        );
      if (p === "/mkdir" && m === "POST") {
        await this.files.mkdir(loc.parse(await json(req)));
        return reply(res);
      }
      if (p === "/bench" && m === "POST") {
        let bytes = 0;
        for await (const b of req) {
          bytes += b.length;
          check(bytes <= CHUNK, "超出测速上限");
        }
        return reply(res, { bytes });
      }
    }
    res.setHeader("Tus-Resumable", "1.0.0");
    if (m === "OPTIONS") {
      res.setHeader("Tus-Version", "1.0.0");
      res.setHeader("Tus-Extension", "creation,termination");
      res.writeHead(204);
      res.end();
      return;
    }
    if (
      m !== "POST" &&
      req.headers["tus-resumable"] !== "1.0.0" &&
      m !== "DELETE"
    )
      return reply(res, { error: "需要 tus 1.0.0" }, 412);
    if (p === "/files" && m === "POST") {
      const match = /^transfer ([A-Za-z0-9+/=]+)$/.exec(
        String(req.headers["upload-metadata"] || ""),
      );
      check(match, "缺少文件元数据");
      const input = meta.parse(
        JSON.parse(Buffer.from(match[1], "base64").toString("utf8")),
      );
      if (grant) scope(grant, input);
      check(
        req.headers["tus-resumable"] === "1.0.0" &&
          Number(req.headers["upload-length"]) === input.size,
        "上传长度无效",
      );
      const r = await this.rx.begin(input, id);
      res.setHeader("Location", "/files/" + input.id);
      return reply(res, { skip: r.skip, final: r.final, sha: r.sha }, 201);
    }
    const parts = /^\/files\/([a-f0-9-]{36})(\/commit)?$/.exec(p);
    check(parts, "未知请求");
    const fid = parts[1],
      r = this.rx.read(fid, id);
    if (grant) scope(grant, r);
    if (m === "HEAD") {
      res.setHeader("Upload-Length", r.size);
      res.setHeader("Upload-Offset", r.offset);
      res.end();
      return;
    }
    if (m === "PATCH") {
      check(
        req.headers["tus-resumable"] === "1.0.0" &&
          req.headers["content-type"] === "application/offset+octet-stream",
        "tus 版本或类型不符",
      );
      const offset = await this.rx.patch(
        fid,
        id,
        Number(req.headers["upload-offset"]),
        Number(req.headers["content-length"]),
        req,
      );
      res.setHeader("Upload-Offset", offset);
      res.writeHead(204);
      res.end();
      return;
    }
    if (m === "DELETE") {
      await this.rx.discard(fid, id);
      res.writeHead(204);
      res.end();
      return;
    }
    check(m === "POST" && parts[2], "无效操作");
    const data = await json(req);
    const result = await this.rx.finish(
      fid,
      id,
      z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .parse(data.sha),
      valid,
    );
    reply(res, { sha: result.sha, final: result.final, skip: result.skip });
  }
}
