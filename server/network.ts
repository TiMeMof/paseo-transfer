import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { isIPv4 } from "node:net";
import { check } from "./files";
import { type Peer, type Route, type DeviceRole } from "../shared/model";
const exe =
  process.platform === "win32"
    ? join(process.env.ProgramFiles!, "Tailscale", "tailscale.exe")
    : "tailscale";
const run = async (...args: string[]) =>
  (
    await promisify(execFile)(exe, args, {
      timeout: 8000,
      maxBuffer: 8388608,
      windowsHide: true,
    })
  ).stdout;
export interface Network {
  snapshot(): Promise<{ self: Peer; peers: Peer[] }>;
  who(ip: string): Promise<string>;
  ping(ip: string): Promise<number | undefined>;
}
type Owner = { UserID: number; Tags?: string[]; Sharee?: boolean };
export function sameOwner(me: Owner, peer: Owner) {
  return (
    Number.isSafeInteger(me.UserID) &&
    me.UserID > 0 &&
    me.UserID === peer.UserID &&
    !me.Tags?.length &&
    !peer.Tags?.length &&
    !peer.Sharee
  );
}
function describe(p: any, me: Owner): Peer {
  const ip = p.TailscaleIPs.find((x: string) => isIPv4(x));
  check(
    ip && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip) && p.ID,
    "找不到 Tailscale IPv4 或设备 ID",
  );
  return {
    id: p.ID,
    name: p.DNSName?.split(".")[0] || p.HostName,
    os: p.OS,
    owned: sameOwner(me, p),
    ip,
    online: p.Online,
    endpoint: p.CurAddr || "",
    via: p.PeerRelay ? "peer:" + p.PeerRelay : p.Active ? p.Relay || "" : "",
  };
}
export const tailscale: Network = {
  async snapshot() {
    const s = JSON.parse(await run("status", "--json"));
    check(s.BackendState === "Running", "Tailscale " + s.BackendState);
    return {
      self: describe(s.Self, s.Self),
      peers: Object.values(s.Peer).map((p) => describe(p, s.Self)),
    };
  },
  async who(ip) {
    return JSON.parse(await run("whois", "--json", ip)).Node.StableID;
  },
  async ping(ip) {
    try {
      const s = await run(
        "ping",
        "--c=1",
        "--until-direct=false",
        "--timeout=2s",
        ip,
      );
      const m = s.match(/ in ([\d.]+)(ms|s)/);
      return m ? Number(m[1]) * (m[2] === "s" ? 1000 : 1) : undefined;
    } catch (e) {
      if (
        /timed out|no reply|direct connection not established/i.test(
          String((e as any).stdout),
        )
      )
        return undefined;
      throw e;
    }
  },
};
function subnet(ip: string, mask: string) {
  const m = mask.split(".");
  return ip
    .split(".")
    .map((x, i) => Number(x) & Number(m[i]))
    .join(".");
}
export function classify(p: Peer): Route {
  if (!p.online) return { kind: "offline", endpoint: "" };
  if (p.via.startsWith("peer:"))
    return { kind: "peer", endpoint: p.via.slice(5) };
  if (!p.endpoint) return { kind: p.via ? "derp" : "waiting", endpoint: p.via };
  const ip = p.endpoint.split(":")[0];
  const lan =
    isIPv4(ip) &&
    Object.values(networkInterfaces())
      .flat()
      .some(
        (n) =>
          n &&
          !n.internal &&
          n.family === "IPv4" &&
          subnet(n.address, n.netmask) === subnet(ip, n.netmask),
      );
  return { kind: lan ? "lan" : "p2p", endpoint: p.endpoint };
}
export const direct = (r: Route) => r.kind === "lan" || r.kind === "p2p";
export class Monitor {
  self!: Peer;
  peers = new Map<string, Peer>();
  routes = new Map<string, Route>();
  private since = new Map<string, number>();
  private lastProbe = new Map<string, number>();
  private pinging = new Set<string>();
  private pending?: Promise<void>;
  connected = false;
  constructor(
    public net: Network,
    private isBlocked: (id: string) => boolean,
  ) {}
  role(id: string): DeviceRole {
    const p = this.peers.get(id);
    if (!this.connected || !p?.owned) return "other";
    if (this.isBlocked(id)) return "blocked";
    switch (p.os.toLowerCase()) {
      case "windows":
      case "linux":
      case "macos":
      case "darwin":
        return "computer";
      case "ios":
      case "android":
        return "phone";
      default:
        return "other";
    }
  }
  computer(id: string) {
    check(
      this.role(id) === "computer",
      "仅允许同一 Tailscale 账号下未被屏蔽的电脑",
    );
    return this.peer(id);
  }
  refresh() {
    if (!this.pending)
      this.pending = this.net
        .snapshot()
        .then(({ self, peers }) => {
          this.connected = self.online;
          this.self = self;
          this.peers = new Map(peers.map((p) => [p.id, p]));
          for (const p of peers) {
            const r = classify(p);
            const old = this.routes.get(p.id);
            if (direct(r) || !p.online || r.kind === "waiting")
              this.since.delete(p.id);
            else if (!this.since.has(p.id)) this.since.set(p.id, Date.now());
            this.routes.set(p.id, {
              ...r,
              rtt:
                old?.endpoint === r.endpoint && old?.kind === r.kind
                  ? old.rtt
                  : undefined,
            });
          }
        })
        .catch((e) => {
          this.connected = false;
          this.peers.clear();
          this.routes.clear();
          this.since.clear();
          throw e;
        })
        .finally(() => {
          this.pending = undefined;
        });
    return this.pending;
  }
  peer(id: string) {
    const p = this.peers.get(id);
    check(p, "找不到 Tailscale 设备");
    return p;
  }
  route(id: string): Route {
    return this.peers.has(id)
      ? this.routes.get(id)!
      : { kind: "offline", endpoint: "" };
  }
  async probe(id: string, interval = 5000) {
    const p = this.peers.get(id);
    if (
      !p?.online ||
      this.pinging.has(id) ||
      Date.now() - (this.lastProbe.get(id) ?? 0) < interval
    )
      return;
    this.pinging.add(id);
    this.lastProbe.set(id, Date.now());
    try {
      const rtt = await this.net.ping(p.ip);
      await this.refresh();
      this.route(id).rtt = rtt;
    } finally {
      this.pinging.delete(id);
    }
  }
  blocked(id: string, now = Date.now()) {
    return now - (this.since.get(id) ?? now) >= 15000;
  }
}
