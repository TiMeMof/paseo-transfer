import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { Service } from "../server/service";
import { type Peer, type Job, type Order } from "../shared/model";
import { setTimeout as delay } from "node:timers/promises";
export async function until(test: () => unknown, max = 10000) {
  const start = Date.now();
  while (!test()) {
    if (Date.now() - start > max) throw Error("test timeout");
    await delay(15);
  }
}
export async function pair(port = 24982) {
  const tmp = await mkdtemp(join(tmpdir(), "paseo-test-"));
  const left = join(tmp, "left"),
    right = join(tmp, "right");
  await mkdir(left);
  await mkdir(right);
  const nodes = ["a", "b", "m"].map((id, i): Peer => ({
    id,
    ip: "127.0.0." + (i + 1),
    name: id,
    os: i === 2 ? "ios" : "linux",
    online: true,
    owned: true,
    endpoint: "127.0.0." + (i + 1) + ":41641",
    via: "",
  }));
  const note: Job[] = [];
  const service = (i: number) =>
    new Service(
      join(tmp, "db" + i),
      {
        snapshot: async () => ({
          self: nodes[i],
          peers: nodes.filter((n) => n !== nodes[i]),
        }),
        who: async (ip) => nodes.find((n) => n.ip === ip)!.id,
        ping: async () => 1,
      },
      async (j) => {
        note.push(j);
      },
      port,
    );
  let a = service(0),
    b = service(1);
  await Promise.all([a.start(), b.start()]);
  assert.equal(a.issue + b.issue, "");
  const src = await a.files.grant(left, true);
  const dst = await b.files.grant(right, true);
  function order(path: string, conflict: Order["conflict"] = "keep"): Order {
    return {
      items: [{ root: src, path }],
      to: "b",
      dest: { root: dst, path: "" },
      conflict,
    };
  }
  return {
    tmp,
    left,
    right,
    src,
    dst,
    nodes,
    note,
    order,
    port,
    get a() {
      return a;
    },
    get b() {
      return b;
    },
    async restart() {
      await a.close();
      await b.close();
      b = service(1);
      a = service(0);
      await b.start();
      await a.start();
    },
    async close() {
      await a.close();
      await b.close();
      await rm(tmp, { force: true, recursive: true });
    },
  };
}
