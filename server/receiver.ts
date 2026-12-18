import * as fs from "node:fs/promises";
import path from "node:path";
import { type Meta, CHUNK } from "../shared/model";
import { type Files, check, digest, stat, segment } from "./files";
type Receipt = Meta & {
  owner: string;
  offset: number;
  final?: string;
  sha?: string;
  skip?: boolean;
  committing?: boolean;
};
export const room = (free: number, remaining: number) =>
  check(free >= remaining, "接收端磁盘空间不足");
export class Receiver {
  busy = new Set<string>();
  constructor(public files: Files) {}
  get db() {
    return this.files.db;
  }
  async exclusive<T>(id: string, work: () => Promise<T>) {
    check(!this.busy.has(id), "文件正在写入");
    this.busy.add(id);
    try {
      return await work();
    } finally {
      this.busy.delete(id);
    }
  }
  async paths(m: Meta) {
    check(m.dest.path, "缺少文件名");
    const target = await this.files.resolve(m.dest, true, true);
    return {
      target,
      tmp: path.join(path.dirname(target), "__paseo_tmp_" + m.id),
    };
  }
  read(id: string, owner: string) {
    const r = this.db.get<Receipt>("in:" + id);
    check(r && r.owner === owner, "没有对应的接收任务");
    return r;
  }
  save(r: Receipt) {
    this.db.set("in:" + r.id, r);
    return r;
  }
  // A crash can separate link(), unlink() and the SQLite completion record.
  private async recoverCommit(r: Receipt) {
    const parent = path.posix.dirname(r.dest.path);
    const dir = await this.files.resolve(
      { root: r.dest.root, path: parent === "." ? "" : parent },
      true,
    );
    const name = path.posix.basename(r.final!);
    segment(name);
    const final = path.join(dir, name);
    this.files.access.check(final);
    const tmp = path.join(dir, "__paseo_tmp_" + r.id);
    const partial = await stat(tmp);
    const saved = await stat(final);
    const linked =
      saved?.isFile() &&
      partial?.isFile() &&
      partial.nlink === 2 &&
      partial.dev === saved.dev &&
      partial.ino === saved.ino;
    if (linked || !partial) {
      check(
        saved?.isFile() &&
          (linked || saved.nlink === 1) &&
          (await digest(final)) === r.sha,
        "提交结果异常",
      );
      if (linked) await fs.unlink(tmp);
    } else {
      delete r.final;
      delete r.sha;
    }
    r.committing = false;
    this.save(r);
  }
  async begin(m: Meta, owner: string) {
    return this.exclusive(m.id, async () => {
      const old = this.db.get<Receipt>("in:" + m.id);
      if (old) {
        check(
          old.owner === owner &&
            old.size === m.size &&
            old.dest.root === m.dest.root &&
            old.dest.path === m.dest.path &&
            old.mtime === m.mtime &&
            old.conflict === m.conflict,
          "任务与原文件不一致",
        );
        if (old.committing) await this.recoverCommit(old);
      }
      const { target, tmp } = await this.paths(m);
      if (old?.final || old?.skip) return old;
      const existing = await stat(target);
      check(!existing || existing.isFile(), "目标存在同名目录");
      const r = old ?? { ...m, owner, offset: 0 };
      if (!old && existing && m.conflict === "skip")
        return this.save({ ...r, skip: true });
      const s = await stat(tmp);
      if (s) check(old && s.isFile() && s.nlink === 1, "临时文件异常");
      r.offset = s ? Math.min(s.size, r.offset) : 0;
      const disk = await fs.statfs(path.dirname(target));
      room(disk.bsize * disk.bavail, r.size - r.offset);
      this.save(r);
      if (!s) await fs.writeFile(tmp, "", { flag: "wx", mode: 0o600 });
      else if (s.size !== r.offset) await fs.truncate(tmp, r.offset);
      return r;
    });
  }
  async patch(
    id: string,
    owner: string,
    offset: number,
    len: number,
    body: AsyncIterable<Buffer>,
  ) {
    return this.exclusive(id, async () => {
      const r = this.read(id, owner);
      check(!r.final && !r.skip && offset === r.offset, "断点偏移不匹配");
      check(
        Number.isSafeInteger(len) &&
          len > 0 &&
          len <= CHUNK &&
          offset + len <= r.size,
        "数据块大小无效",
      );
      const { tmp } = await this.paths(r);
      const st = await fs.lstat(tmp);
      check(st.isFile() && st.nlink === 1, "无效的临时文件");
      const fd = await fs.open(tmp, "r+");
      try {
        let n = 0;
        for await (const b of body) {
          check(n + b.length <= len, "数据块超出长度");
          let written = 0;
          while (written < b.length) {
            const { bytesWritten } = await fd.write(
              b,
              written,
              b.length - written,
              offset + n + written,
            );
            check(bytesWritten, "写入失败");
            written += bytesWritten;
          }
          n += b.length;
        }
        check(n === len, "数据块不完整");
        r.offset += n;
        this.save(r);
        return r.offset;
      } finally {
        await fd.close();
      }
    });
  }
  async finish(
    id: string,
    owner: string,
    hash: string,
    authorized: () => boolean,
  ) {
    return this.exclusive(id, async () => {
      const r = this.read(id, owner);
      if (r.final && !r.committing) return r;
      check(r.offset === r.size && !r.skip, "文件尚未完整接收");
      const { target, tmp } = await this.paths(r);
      const s = await fs.lstat(tmp);
      check(
        s.isFile() && s.nlink === 1 && s.size === r.size,
        "临时文件大小不符",
      );
      const fd = await fs.open(tmp, "r+");
      try {
        await fd.sync();
      } finally {
        await fd.close();
      }
      const got = await digest(tmp);
      if (got !== hash) {
        await fs.truncate(tmp, 0);
        r.offset = 0;
        this.save(r);
        throw Error("SHA-256 不匹配，重试将重新上传");
      }
      check(authorized(), "已撤销授权");
      await this.paths(r);
      const ext = path.extname(target),
        base = path.basename(target, ext);
      if (r.conflict === "skip" && (await stat(target))) {
        await fs.unlink(tmp);
        r.skip = true;
        return this.save(r);
      }
      for (let i = 0; ; i++) {
        const name =
          i === 0 ? path.basename(target) : base + " (" + i + ")" + ext;
        const destination = path.join(path.dirname(target), name);
        this.files.access.check(destination);
        r.final = path.posix.join(path.posix.dirname(r.dest.path), name);
        r.sha = got;
        r.committing = true;
        this.save(r);
        if (r.conflict === "replace") {
          await fs.rename(tmp, target);
          break;
        }
        try {
          await fs.link(tmp, destination);
        } catch (e) {
          if (
            (e as NodeJS.ErrnoException).code === "EEXIST" &&
            r.conflict === "keep"
          )
            continue;
          throw e;
        }
        await fs.unlink(tmp);
        break;
      }
      r.committing = false;
      return this.save(r);
    });
  }
  async discard(id: string, owner: string) {
    return this.exclusive(id, async () => {
      const r = this.read(id, owner);
      if (r.final || r.skip) return;
      const { tmp } = await this.paths(r);
      if (await stat(tmp)) await fs.unlink(tmp);
      this.db.del("in:" + id);
    });
  }
}
