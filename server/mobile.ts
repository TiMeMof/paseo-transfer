import type { Loc, Order, Meta } from "../shared/model";
import { check } from "./files";
import { posix } from "node:path";
import { secret } from "./http";
export type Grant = {
  owner: string;
  loc: Loc;
  mode: "get" | "put";
  conflict: Order["conflict"];
  expires: number;
  allow: boolean;
};
export class Passes {
  tickets = new Map<string, Grant>();
  sessions = new Map<string, Grant>();
  ticket(
    owner: string,
    loc: Loc,
    mode: Grant["mode"],
    conflict: Grant["conflict"],
  ) {
    const key = secret();
    this.tickets.set(key, {
      owner,
      loc,
      mode,
      conflict,
      expires: Date.now() + 120000,
      allow: false,
    });
    return key;
  }
  exchange(key: string, id: string) {
    const t = this.tickets.get(key);
    check(t && t.owner === id && Date.now() < t.expires, "链接已使用或过期");
    this.tickets.delete(key);
    const cookie = secret();
    this.sessions.set(cookie, { ...t, expires: Date.now() + 12 * 3600000 });
    return cookie;
  }
  revoke(id: string) {
    for (const m of [this.sessions, this.tickets])
      for (const [k, v] of m) if (v.owner === id) m.delete(k);
  }
  clean() {
    for (const m of [this.sessions, this.tickets])
      for (const [k, v] of m) if (v.expires < Date.now()) m.delete(k);
  }
}
export function scope(g: Grant, { dest: m, conflict }: Meta) {
  check(conflict === g.conflict, "手机上传策略与授权不符");
  check(
    g.mode === "put" &&
      g.loc.root === m.root &&
      posix.dirname("/" + m.path) === posix.join("/", g.loc.path),
    "超出手机上传范围",
  );
}
