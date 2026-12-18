import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  writeFile,
  utimes,
  readFile,
  link,
  unlink,
  symlink,
  mkdir,
  truncate,
  readdir,
  stat,
} from "node:fs/promises";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { pair, until } from "./pair";
import { CHUNK, terminal } from "../shared/model";
import { room } from "../server/receiver";
import { request } from "../server/http";
import { classify, sameOwner } from "../server/network";
test("Windows installer is private to one device, expires and honors block", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  const id = createHash("sha256").update("b").digest("hex");
  const folder = join(x.a.files.privateDir, "delivery", id);
  const name = "Paseo-Windows.zip";
  const file = join(folder, name);
  const get = (ip = "127.0.0.2", method = "GET") =>
    request("127.0.0.1", ip, x.port, method, "/" + name);
  await assert.rejects(get(), /未授权/);
  await mkdir(folder, { recursive: true });
  await writeFile(file, '{"package":8}');
  assert.equal((await get()).body.package, 8);
  assert.equal(
    (await get("127.0.0.2", "HEAD")).headers["content-length"],
    "13",
  );
  await assert.rejects(get("127.0.0.3"), /未授权/);
  x.nodes[2].os = "windows";
  await x.a.mon.refresh();
  await assert.rejects(get("127.0.0.3"), /未授权/);
  await x.a.execute({ op: "block", id: "b", blocked: true });
  await assert.rejects(get(), /未授权/);
  await x.a.execute({ op: "block", id: "b", blocked: false });
  await utimes(file, 0, 0);
  await assert.rejects(get(), /未授权/);
});
test("only own untagged Tailscale devices qualify", () => {
  const me = { UserID: 123 };
  assert.equal(sameOwner(me, { UserID: 123 }), true);
  assert.equal(sameOwner(me, { UserID: 456 }), false);
  assert.equal(sameOwner(me, { ...me, Tags: ["tag:host"] }), false);
  assert.equal(sameOwner(me, { ...me, Sharee: true }), false);
  assert.equal(sameOwner({ UserID: 0 }, { UserID: 0 }), false);
});
test("automatic access, Tailscale identity and local block", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  assert.deepEqual(x.a.db.all("key:"), []);
  assert.deepEqual(x.b.db.all("key:"), []);
  const list = () => x.b.execute({ op: "list", host: "a" });
  assert.equal((await list()).roots[0].id, x.src);
  const control = (ip: string, target: string) =>
    request(
      "127.0.0.1",
      ip,
      x.port,
      "POST",
      "/control",
      { op: "list", host: "a" },
      { "X-Transfer-Target": target },
    );
  await assert.rejects(control("127.0.0.3", "a"), /未授权/);
  await assert.rejects(control("127.0.0.2", "different-device"), /未授权/);
  const who = x.a.mon.net.who;
  x.a.mon.net.who = async () => "b";
  await assert.rejects(control("127.0.0.3", "a"), /未授权/);
  x.a.mon.net.who = who;
  x.nodes[1].owned = false;
  await x.a.mon.refresh();
  await assert.rejects(list(), /未授权/);
  await assert.rejects(x.a.queue.enqueue(x.order("x")), /Tailscale/);
  x.nodes[1].owned = true;
  await x.a.mon.refresh();
  await assert.rejects(
    x.b.call("a", "POST", "/control", { op: "root", dir: "/", writable: true }),
    /未授权/,
  );
  const path = await x.b.execute({ op: "route", host: "a", to: "b" });
  assert.equal(path.endpoint, x.nodes[1].endpoint);
  assert.equal(path.rtt, 1);
  await x.a.execute({ op: "block", id: "b", blocked: true });
  await assert.rejects(list(), /未授权/);
  await x.restart();
  await assert.rejects(list(), /未授权/);
  await x.a.execute({ op: "block", id: "b", blocked: false });
  assert.equal((await list()).roots[0].id, x.src);
});
test("paths, revoked and read-only roots, disk space", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  await symlink(x.right, join(x.left, "escape"), "dir");
  for (const path of [
    "escape",
    "../right",
    "x/../../b",
    "C:\\secret",
    "/absolute",
    "..",
    "a:b",
    "NUL",
    "foo.",
    "__paseo_tmp_a",
  ])
    await assert.rejects(x.a.files.resolve({ root: x.src, path }, true, true));
  await x.a.files.grant(x.left, false);
  await assert.rejects(x.a.files.mkdir({ root: x.src, path: "a" }), /只读/);
  await x.a.execute({ op: "unroot", id: x.src });
  await assert.rejects(x.a.files.resolve({ root: x.src, path: "" }), /撤销/);
  assert.throws(() => room(10, 20), /不足/);
});
test("both directions, nested folders, empty, duplicate, skip and replace", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  await mkdir(join(x.left, "folder/empty"), { recursive: true });
  const bytes = randomBytes(CHUNK + 51);
  await writeFile(join(x.left, "folder/小样"), bytes);
  await writeFile(join(x.left, "folder/blank"), "");
  const send = async (conflict: "skip" | "keep" | "replace") => {
    await x.b.execute({
      op: "start",
      host: "a",
      order: x.order("folder", conflict),
    });
    await until(() =>
      x.a.queue
        .jobs()
        .every((j) => terminal(j.status) || j.status === "failed"),
    );
    for (const j of x.a.queue.jobs())
      assert.notEqual(j.status, "failed", j.error);
  };
  await send("keep");
  assert.deepEqual(await readFile(join(x.right, "folder/小样")), bytes);
  assert.equal((await stat(join(x.right, "folder/blank"))).size, 0);
  assert.deepEqual(await readdir(join(x.right, "folder/empty")), []);
  await send("keep");
  assert.deepEqual(await readFile(join(x.right, "folder/小样 (1)")), bytes);
  await writeFile(join(x.left, "folder/小样"), "updated");
  await send("skip");
  assert.deepEqual(await readFile(join(x.right, "folder/小样")), bytes);
  await send("replace");
  assert.equal(await readFile(join(x.right, "folder/小样"), "utf8"), "updated");
  await x.b.queue.enqueue({
    to: "a",
    items: [{ root: x.dst, path: "folder/小样" }],
    dest: { root: x.src, path: "" },
    conflict: "keep",
  });
  await until(() => x.b.queue.jobs()[0].status === "done");
  assert.equal(await readFile(join(x.left, "小样"), "utf8"), "updated");
});
test("restart between target publication, temp removal and final SQLite write", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  for (const remove of [false, true]) {
    const path = remove ? "after" : "before";
    const id = randomUUID();
    const m = {
      id,
      size: 4,
      mtime: 1,
      dest: { root: x.dst, path },
      conflict: "keep" as const,
    };
    const sha = createHash("sha256").update("test").digest("hex");
    await x.b.rx.begin(m, "a");
    await x.b.rx.patch(
      id,
      "a",
      0,
      4,
      (async function* () {
        yield Buffer.from("test");
      })(),
    );
    x.b.db.set("in:" + id, {
      ...x.b.rx.read(id, "a"),
      final: path,
      sha,
      committing: true,
    });
    const { target, tmp } = await x.b.rx.paths(m);
    await link(tmp, target);
    if (remove) await unlink(tmp);
    await x.restart();
    const result = await x.b.rx.begin(m, "a");
    assert.equal(result.final, path);
    assert.equal(result.sha, sha);
    assert.equal(result.committing, false);
    assert.equal((await stat(target)).nlink, 1);
    assert.equal(await readFile(target, "utf8"), "test");
  }
});
test("bad hash never publishes, partial HEAD and offset", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  const id = randomUUID(),
    r = x.b.rx;
  await r.begin(
    {
      id,
      size: 4,
      dest: { root: x.dst, path: "sample" },
      conflict: "keep",
      mtime: 0,
    },
    "a",
  );
  await assert.rejects(
    r.patch(
      id,
      "a",
      3,
      1,
      (async function* () {
        yield Buffer.from("x");
      })(),
    ),
    /偏移/,
  );
  await r.patch(
    id,
    "a",
    0,
    4,
    (async function* () {
      yield Buffer.from("test");
    })(),
  );
  await assert.rejects(
    r.finish(id, "a", "no", () => true),
    /SHA/,
  );
  assert.equal(r.read(id, "a").offset, 0);
  assert.equal((await readdir(x.right)).includes("sample"), false);
});
test("interrupted sender resumes from acked offset after both restarts", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  const path = join(x.left, "big");
  await writeFile(path, randomBytes(200));
  await truncate(path, CHUNK * 8 + 5);
  await x.a.queue.enqueue(x.order("big"));
  await until(() => x.a.queue.jobs()[0].offset >= CHUNK);
  const j = x.a.queue.jobs()[0];
  await x.a.queue.change(j.id, "pause");
  const resume = x.b.rx.read(j.id, "a").offset;
  await x.restart();
  assert.equal(x.a.queue.jobs()[0].status, "paused");
  const offsets: number[] = [];
  const call = x.a.queue.call;
  x.a.queue.call = (...args) => {
    if (args[1] === "PATCH") offsets.push(Number(args[4]?.["Upload-Offset"]));
    return call(...args);
  };
  await x.a.queue.change(j.id, "resume");
  await until(() => x.a.queue.jobs()[0].status === "done");
  assert.equal(offsets[0], resume);
  assert.equal(
    x.a.queue.jobs()[0].sha,
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  );
});
test("direct and relay policy, offline, changed source", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  const p = x.nodes[1],
    mon = x.a.mon;
  p.endpoint = "";
  p.via = "hkg";
  await mon.refresh();
  assert.equal(mon.route("b").kind, "derp");
  assert.equal(mon.blocked("b", Date.now() + 14000), false);
  assert.ok(mon.blocked("b", Date.now() + 15000));
  assert.equal(classify({ ...p, via: "peer:abc" }).kind, "peer");
  assert.equal(classify({ ...p, endpoint: "[2406:da1e::1]:516" }).kind, "p2p");
  await writeFile(join(x.left, "s"), "old");
  p.online = false;
  await mon.refresh();
  await x.a.queue.enqueue(x.order("s"));
  const j = x.a.queue.jobs()[0];
  assert.equal(j.status, "offline");
  await writeFile(join(x.left, "s"), "changed");
  p.online = true;
  p.endpoint = "127.0.0.2:41641";
  await mon.refresh();
  x.a.queue.schedule();
  await until(() => x.a.queue.jobs()[0].status === "failed");
  assert.match(x.a.queue.jobs()[0].error!, /源文件/);
});
test("phone one-use, scope, byte ranges, revoke", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  await writeFile(join(x.left, "doc"), "abcdef");
  await assert.rejects(
    x.a.execute({
      op: "link",
      host: "a",
      phone: "b",
      loc: { root: x.src, path: "doc" },
      mode: "get",
    }),
    /手机/,
  );
  const url = await x.a.execute({
    op: "link",
    host: "a",
    phone: "m",
    loc: { root: x.src, path: "doc" },
    mode: "get",
  });
  const token = url.split("#")[1];
  const opts = {
    method: "POST",
    headers: { authorization: "Bearer " + token },
  };
  const issue = await fetch(url + "no", opts);
  assert.equal(issue.status, 403);
  // Local fetch originates from 127.0.0.1. Bind the authorized mobile source explicitly.
  const { headers } = await request(
    "127.0.0.1",
    "127.0.0.3",
    x.port,
    "POST",
    "/exchange",
    undefined,
    opts.headers,
  );
  await assert.rejects(
    request(
      "127.0.0.1",
      "127.0.0.3",
      x.port,
      "POST",
      "/exchange",
      undefined,
      opts.headers,
    ),
    /过期/,
  );
  const cookie = headers["set-cookie"]![0].split(";")[0];
  await assert.rejects(
    request(
      "127.0.0.1",
      "127.0.0.3",
      x.port,
      "POST",
      "/control",
      { op: "list", host: "a" },
      { cookie, "x-transfer": "1" },
    ),
    /未授权/,
  );
  const http = await import("node:http");
  const get = () =>
    new Promise<any>((resolve, reject) =>
      http
        .get(
          {
            host: "127.0.0.1",
            port: x.port,
            path: "/download",
            localAddress: "127.0.0.3",
            headers: { cookie, range: "bytes=1-3" },
          },
          (res) => {
            let data = "";
            res.on("data", (b) => (data += b));
            res.on("end", () => resolve([res.statusCode, data]));
          },
        )
        .on("error", reject),
    );
  assert.deepEqual(await get(), [206, "bcd"]);
  await x.a.execute({ op: "block", id: "m", blocked: true });
  assert.equal((await get())[0], 403);
  await x.a.execute({ op: "block", id: "m", blocked: false });
  assert.equal((await get())[0], 403);
});

test("mid-flight relay transition pauses bytes, recovers on direct and supports consent", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  await writeFile(join(x.left, "via"), "routed");
  let entered = false,
    block = true;
  const call = x.a.queue.call;
  x.a.queue.call = async (...args) => {
    if (block && args[1] === "PATCH") {
      entered = true;
      await new Promise<void>((resolve, reject) =>
        args[5]!.addEventListener("abort", () => reject(Error("paused")), {
          once: true,
        }),
      );
    }
    return call(...args);
  };
  for (const consent of [false, true]) {
    entered = false;
    block = true;
    const peer = x.nodes[1];
    peer.endpoint = "127.0.0.2:41641";
    await x.a.mon.refresh();
    await x.a.queue.enqueue(x.order("via"));
    await until(() => entered);
    const j = x.a.queue.jobs().at(-1)!;
    peer.endpoint = "";
    peer.via = "hkg";
    await x.a.mon.refresh();
    // Advance the Tailscale sample clock without skipping the real abort and HTTP resume.
    const now = Date.now;
    try {
      Date.now = () => now() + 16000;
      await x.a.queue.poll();
    } finally {
      Date.now = now;
    }
    await until(() => !x.a.queue.running.has(j.id));
    assert.equal(x.a.queue.jobs().at(-1)?.status, "relay");
    assert.equal(x.b.rx.read(j.id, "a").offset, 0);
    block = false;
    if (consent) await x.a.queue.change(j.id, "relay");
    else {
      peer.endpoint = "127.0.0.2:41641";
      await x.a.mon.refresh();
      await x.a.queue.poll();
    }
    await until(() => x.a.queue.jobs().at(-1)?.status === "done");
  }
});
test("going offline aborts active data even with relay consent and resumes automatically", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  await writeFile(join(x.left, "online"), "file");
  const call = x.a.queue.call;
  let held = false;
  x.a.queue.call = async (...args) => {
    if (!held && args[1] === "PATCH") {
      held = true;
      await new Promise((_, reject) =>
        args[5]!.addEventListener("abort", () => reject(Error("offline")), {
          once: true,
        }),
      );
    }
    return call(...args);
  };
  x.nodes[1].online = false;
  await x.a.mon.refresh();
  await x.a.queue.enqueue(x.order("online"));
  const j = x.a.queue.jobs()[0];
  await x.a.queue.change(j.id, "relay");
  x.nodes[1].online = true;
  await x.a.tick();
  await until(() => held);
  x.nodes[1].online = false;
  await x.a.tick();
  await until(() => !x.a.queue.running.has(j.id));
  assert.equal(x.a.queue.jobs()[0].status, "offline");
  x.nodes[1].online = true;
  await x.a.tick();
  await until(() => x.a.queue.jobs()[0].status === "done");
  assert.equal(await readFile(join(x.right, "online"), "utf8"), "file");
});
test("sender checks source after pause and removes temporary file on cancel", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  await writeFile(join(x.left, "cancel"), Buffer.from("partial"));
  await truncate(join(x.left, "cancel"), 4 * CHUNK);
  let hold = false;
  const call = x.a.queue.call;
  x.a.queue.call = async (...args) => {
    if (args[1] === "PATCH" && args[4]?.["Upload-Offset"] === String(CHUNK)) {
      hold = true;
      await new Promise<void>((resolve, reject) =>
        args[5]!.addEventListener("abort", () => reject(Error("user pause")), {
          once: true,
        }),
      );
    }
    return call(...args);
  };
  await x.a.queue.enqueue(x.order("cancel"));
  await until(() => hold);
  const { id } = x.a.queue.jobs()[0];
  await x.a.queue.change(id, "pause");
  await writeFile(join(x.left, "cancel"), "different");
  await x.a.queue.change(id, "resume");
  await until(() => x.a.queue.jobs()[0].status === "failed");
  await x.a.queue.change(id, "cancel");
  assert.deepEqual(await readdir(x.right), []);
});

test("a phone link binds conflict handling when issued, including resumed uploads", async (t) => {
  const x = await pair();
  t.after(() => x.close());
  const loc = { root: x.src, path: "" };
  const url = await x.b.execute({
    op: "link",
    host: "a",
    phone: "m",
    mode: "put",
    loc,
    conflict: "skip",
  });
  const { headers } = await request(
    "127.0.0.1",
    "127.0.0.3",
    x.port,
    "POST",
    "/exchange",
    undefined,
    { authorization: "Bearer " + url.split("#")[1] },
  );
  const cookie = headers["set-cookie"]![0].split(";")[0];
  const meta = {
    id: randomUUID(),
    size: 1,
    mtime: 1,
    conflict: "replace" as const,
    dest: { root: x.src, path: "duplicate" },
  };
  const auth = { cookie, "x-transfer": "1", "tus-resumable": "1.0.0" };
  const send = (method: string, path: string) =>
    request("127.0.0.1", "127.0.0.3", x.port, method, path, undefined, {
      ...auth,
      "upload-length": "1",
      "upload-metadata":
        "transfer " + Buffer.from(JSON.stringify(meta)).toString("base64"),
    });
  assert.equal((await send("GET", "/session")).body.conflict, "skip");
  await assert.rejects(send("POST", "/files"), /策略/);
  await x.a.rx.begin(meta, "m");
  await assert.rejects(send("POST", "/files/" + meta.id + "/commit"), /策略/);
});
