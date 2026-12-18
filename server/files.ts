import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import { createReadStream, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { Root, Loc, Entry } from "../shared/model";
export class DB {
  db: DatabaseSync;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT NOT NULL)",
    );
  }
  get<T>(k: string): T | undefined {
    const r = this.db.prepare("select v from kv where k=?").get(k);
    if (r) return JSON.parse(String(r.v));
  }
  all<T>(prefix: string): T[] {
    return this.db
      .prepare("select v from kv where substr(k,1,?)=?")
      .all(prefix.length, prefix)
      .map((r) => JSON.parse(String(r.v)));
  }
  set(k: string, v: unknown) {
    this.db
      .prepare("insert or replace into kv values (?,?)")
      .run(k, JSON.stringify(v));
  }
  del(k: string) {
    this.db.prepare("delete from kv where k=?").run(k);
  }
  close() {
    this.db.close();
  }
}
export function check(ok: unknown, msg: string): asserts ok {
  if (!ok) throw new Error(msg);
}
export function err(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
export function segment(s: string) {
  check(
    s &&
      s !== "." &&
      s !== ".." &&
      !/[\/\\:*?"<>|\x00-\x1f]|[. ]$/.test(s) &&
      !/^(__paseo_tmp_|(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))/i.test(s),
    "不支持的文件名 " + s,
  );
}
export async function stat(p: string) {
  try {
    return await fs.lstat(p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw e;
  }
}
export async function digest(p: string, signal?: AbortSignal) {
  const h = createHash("sha256");
  for await (const b of createReadStream(p, {
    highWaterMark: 1024 * 1024,
    signal,
  }))
    h.update(b);
  return h.digest("hex");
}
export function inside(base: string, target: string, paths = path) {
  const r = paths.relative(base, target);
  return !paths.isAbsolute(r) && r !== ".." && !r.startsWith(".." + paths.sep);
}

const privateNames = new Set([
  ".paseo",
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".docker",
  ".config",
  ".local",
  ".codex",
  ".claude",
  ".git",
  ".git-credentials",
  ".npmrc",
  ".netrc",
  "appdata",
]);

// Use both the requested and canonical paths, including for direct grants.
export class Access {
  constructor(
    readonly home: string,
    private privateDirs: string[],
    private paths = path,
  ) {}
  protected(target: string) {
    const p = this.paths;
    const absolute = p.resolve(target);
    if (this.privateDirs.some((dir) => inside(dir, absolute, p))) return true;
    const names = absolute.toLowerCase().split(p.sep);
    if (
      names.some(
        (s) => privateNames.has(s) || s === ".env" || s.startsWith(".env."),
      )
    )
      return true;
    if (!inside(this.home, absolute, p)) return false;
    const first = p.relative(this.home, absolute).split(p.sep)[0].toLowerCase();
    return (
      first.startsWith(".") ||
      first.startsWith("ntuser.") ||
      first === "paseo-transfer"
    );
  }
  isHome(dir: string) {
    return this.paths.relative(this.home, dir) === "";
  }
  check(target: string) {
    check(!this.protected(target), "受保护的敏感路径，不能共享或访问");
  }
}

export class Files {
  readonly access: Access;
  constructor(
    public db: DB,
    readonly privateDir: string,
    home = realpathSync(homedir()),
    paseoHome = process.env.PASEO_HOME,
  ) {
    const dirs = [privateDir];
    if (paseoHome) dirs.push(realpathSync(paseoHome));
    this.access = new Access(home, dirs);
  }
  private roots() {
    return this.db
      .all<Root>("root:")
      .filter((r) => !this.access.protected(r.dir));
  }
  async grant(dir: string, writable: boolean) {
    check(path.isAbsolute(dir), "请输入绝对路径");
    this.access.check(dir);
    dir = await fs.realpath(dir);
    this.access.check(dir);
    check((await fs.stat(dir)).isDirectory(), "需要目录");
    check(
      !inside(dir, this.privateDir) || this.access.isHome(dir),
      "请授权本机主目录或更具体的文件夹",
    );
    const roots = this.roots();
    const found = roots.find((r) => !path.relative(r.dir, dir));
    for (const r of roots) {
      if (r === found) continue;
      const parent = inside(r.dir, dir)
        ? r.dir
        : inside(dir, r.dir)
          ? dir
          : undefined;
      check(!parent || this.access.isHome(parent), "与已授权的目录重叠");
    }
    const id = found?.id ?? randomUUID();
    this.db.set("root:" + id, { id, dir, writable });
    return id;
  }
  private location(loc: Loc) {
    const root = this.db.get<Root>("root:" + loc.root);
    check(root, "目录已撤销或不存在");
    const parts = loc.path ? loc.path.split("/") : [];
    for (const s of parts) segment(s);
    // Check before creating any parent. A separately shared child keeps its own
    // permissions and must still exist at its original canonical location.
    const target = path.join(root.dir, ...parts);
    this.access.check(target);
    if (this.access.isHome(root.dir)) {
      const child = this.roots().find(
        (r) => r.id !== root.id && inside(r.dir, target),
      );
      if (child) {
        const rel = path.relative(child.dir, target);
        return { root: child, parts: rel ? rel.split(path.sep) : [] };
      }
    }
    return { root, parts };
  }
  async resolve(loc: Loc, write = false, createParents = false) {
    const { root, parts } = this.location(loc);
    check(!write || root.writable, "目录只读");
    check((await fs.realpath(root.dir)) === root.dir, "目录位置改变");
    let p = root.dir;
    for (const [i, s] of parts.entries()) {
      p = path.join(p, s);
      check(inside(root.dir, p), "越界路径");
      let st = await stat(p);
      if (!st && createParents && i < parts.length - 1) {
        await fs.mkdir(p, { recursive: true });
        st = await fs.lstat(p);
      }
      if (st) {
        check(
          !st.isSymbolicLink() && (st.isFile() || st.isDirectory()),
          "禁止链接或特殊文件",
        );
        const actual = await fs.realpath(p);
        check(path.relative(p, actual) === "", "禁止链接或路径别名");
        if (st.isFile()) check(st.nlink === 1, "禁止硬链接");
      } else check(write && i === parts.length - 1, "路径不存在");
    }
    return p;
  }
  async entries(loc: Loc): Promise<Entry[]> {
    const dir = await this.resolve(loc),
      out: Entry[] = [];
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (
        this.access.protected(file) ||
        /^__paseo_tmp_/i.test(item.name) ||
        !(item.isDirectory() || item.isFile())
      )
        continue;
      const st = await fs.lstat(file);
      if (st.isSymbolicLink() || (st.isFile() && st.nlink !== 1)) continue;
      out.push({
        name: item.name,
        dir: st.isDirectory(),
        size: st.isFile() ? st.size : 0,
        mtime: st.mtimeMs,
      });
    }
    return out.sort(
      (a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name),
    );
  }
  async list(loc?: Loc) {
    const roots = await Promise.all(
      this.roots().map(async (r) => {
        const s = await stat(r.dir);
        if (!s) return r;
        const d = await fs.statfs(r.dir);
        return { ...r, free: d.bavail * d.bsize };
      }),
    );
    if (!loc) return { roots, entries: [] };
    const entries = await this.entries(loc);
    return { roots, entries, writable: this.location(loc).root.writable };
  }
  async mkdir(loc: Loc) {
    check(loc.path, "请选择新目录名");
    const dir = await this.resolve(loc, true, true);
    await fs.mkdir(dir, { recursive: true });
    await this.resolve(loc, true);
  }
}
