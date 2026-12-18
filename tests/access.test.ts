import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { Access, DB, Files } from "../server/files";
import { Receiver } from "../server/receiver";
import { pair, until } from "./pair";
import { canWrite, terminal } from "../shared/model";

test("home is shareable without exposing application state or private paths", async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "transfer-home-")));
  const home = join(dir, "user");
  const data = join(home, ".paseo", "plugin-data", "paseo-transfer");
  const other = join(home, "state");
  for (const name of [
    data,
    other,
    join(home, ".ssh"),
    join(home, ".gnupg"),
    join(home, "AppData"),
    join(home, "Documents"),
  ])
    await mkdir(name, { recursive: true });
  const db = new DB(join(data, "transfer.sqlite"));
  t.after(async () => {
    db.close();
    await rm(dir, { recursive: true });
  });
  const files = new Files(db, data, home, other);
  await writeFile(join(home, ".profile"), "private");
  await writeFile(join(home, "Documents", "report"), "public");
  await symlink(join(home, ".ssh"), join(home, "alias"), "dir");
  db.set("root:stale", {
    id: "stale",
    dir: join(home, ".ssh"),
    writable: true,
  });
  const root = await files.grant(home, false);
  const listing = await files.list({ root, path: "" });
  assert.deepEqual(
    listing.roots.map((r) => r.id),
    [root],
  );
  assert.deepEqual(
    listing.entries.map((e) => e.name),
    ["Documents"],
  );
  assert.equal(
    await readFile(
      await files.resolve({ root, path: "Documents/report" }),
      "utf8",
    ),
    "public",
  );
  await assert.rejects(files.resolve({ root: "stale", path: "" }), /敏感路径/);
  await assert.rejects(files.grant(dir, true), /主目录/);
  await assert.rejects(files.grant(join(home, "alias"), true), /敏感路径/);
  await assert.rejects(files.mkdir({ root, path: "new" }), /只读/);
  assert.equal(await files.grant(home, true), root);
  for (const path of [
    ".paseo",
    ".ssh",
    ".gnupg",
    "AppData",
    "state",
    ".profile",
    ".SSH/key",
    "paseo-transfer",
    "Documents/.env.production",
  ]) {
    await assert.rejects(files.grant(join(home, path), true), /敏感路径/);
    await assert.rejects(files.entries({ root, path }), /敏感路径/);
    await assert.rejects(files.mkdir({ root, path }), /敏感路径/);
    await assert.rejects(
      new Receiver(files).begin(
        {
          id: randomUUID(),
          size: 0,
          mtime: 1,
          conflict: "replace",
          dest: { root, path },
        },
        "peer",
      ),
      /敏感路径/,
    );
  }
  await assert.rejects(
    files.mkdir({ root, path: "uncreated/.SSH/keys" }),
    /敏感路径/,
  );
  assert.ok(!(await readdir(home)).includes("uncreated"));
  await files.mkdir({ root, path: "Documents/photos" });
  assert.deepEqual(await readdir(join(home, "Documents")), [
    "photos",
    "report",
  ]);
});

test("a separately shared folder keeps its permission from either entry", async (t) => {
  const home = await realpath(
    await mkdtemp(join(tmpdir(), "transfer-nested-")),
  );
  const data = join(home, "internal");
  const downloads = join(home, "Downloads");
  const photos = join(home, "Pictures");
  for (const path of [downloads, photos, data]) await mkdir(path);
  const db = new DB(":memory:");
  t.after(async () => {
    db.close();
    await rm(home, { recursive: true });
  });
  const files = new Files(db, data, home);
  const child = await files.grant(downloads, true);
  const root = await files.grant(home, false);
  const sub = await files.grant(photos, false);
  const loc = { root, path: "Downloads" };
  assert.equal(canWrite(await files.list(loc), loc), true);
  await files.mkdir({ root, path: "Downloads/new" });
  await assert.rejects(files.mkdir({ root, path: "other" }), /只读/);
  await assert.rejects(files.grant(join(downloads, "new"), true), /重叠/);
  await files.grant(home, true);
  await files.grant(downloads, false);
  assert.equal(canWrite(await files.list(loc), loc), false);
  await assert.rejects(files.mkdir({ root, path: "Downloads/wrong" }), /只读/);
  await assert.rejects(files.mkdir({ root: child, path: "wrong" }), /只读/);
  await assert.rejects(files.mkdir({ root, path: "Pictures/new" }), /只读/);
  await assert.rejects(files.resolve({ root, path: "internal" }), /敏感路径/);
  db.del("root:" + sub);
  await files.mkdir({ root, path: "Pictures/new" });
  assert.deepEqual(await readdir(downloads), ["new"]);
  assert.deepEqual(await readdir(photos), ["new"]);
});

test("Windows paths are compared by component, case insensitively", () => {
  const policy = new Access(
    "C:\\Users\\User",
    ["D:\\PrivateData\\transfer"],
    win32,
  );
  for (const path of [
    "c:\\USERS\\user\\.SSh\\id",
    "C:/Users/User/a/.Gnupg",
    "C:/Users/User/APPdata/Local",
    "C:/Users/User/.PASEO",
    "C:/Users/User/NTUSER.DAT.LOG1",
    "D:/PRIVATEDATA/TRANSFER/secret",
    "C:/Users/User/docs/../.profile",
    "D:/dataset/.env.local",
  ])
    assert.equal(policy.protected(path), true, path);
  for (const path of [
    "C:\\Users\\User",
    "C:/Users/User/Downloads",
    "D:/PrivateData/transfer-backup",
    "C:/Users/User/Documents/.gitignore",
    "C:/Users/User/Documents/.ssh-notes",
    "D:/dataset/data.env",
  ])
    assert.equal(policy.protected(path), false, path);
});

test("peer RPCs, recursive copies and phone links obey the same exclusions", async (t) => {
  const x = await pair(24987);
  t.after(() => x.close());
  const project = join(x.left, "project");
  await mkdir(join(project, ".ssh"), { recursive: true });
  await writeFile(join(project, ".ssh", "key"), "private");
  await writeFile(join(project, ".env.local"), "private");
  await writeFile(join(project, "report"), "public");
  const loc = { root: x.src, path: "project/.ssh" };
  await assert.rejects(x.b.execute({ op: "list", host: "a", loc }), /敏感路径/);
  await assert.rejects(
    x.b.execute({
      op: "mkdir",
      host: "a",
      loc: { ...loc, path: "project/.ssh/new" },
    }),
    /敏感路径/,
  );
  for (const mode of ["get", "put"] as const) {
    await assert.rejects(
      x.b.execute({ op: "link", host: "a", phone: "m", mode, loc }),
      /敏感路径/,
    );
  }
  await assert.rejects(
    x.b.execute({ op: "start", host: "a", order: x.order("project/.ssh/key") }),
    /敏感路径/,
  );
  await x.b.execute({ op: "start", host: "a", order: x.order("project") });
  await until(() =>
    x.a.queue.jobs().every((j) => terminal(j.status) || j.status === "failed"),
  );
  for (const j of x.a.queue.jobs()) assert.equal(j.status, "done", j.error);
  assert.deepEqual(await readdir(join(x.right, "project")), ["report"]);
  assert.equal(
    await readFile(join(x.right, "project", "report"), "utf8"),
    "public",
  );
});
