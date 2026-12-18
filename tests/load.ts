import { pair, until } from "./pair";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { CHUNK } from "../shared/model";
async function stress() {
  const gb = Number(process.argv[2] ?? 0.1);
  const size = Math.floor(gb * 1e9);
  const space = await fs.statfs(process.env.TMPDIR || "/tmp");
  assert(space.bsize * space.bavail > size + 32e9, "预留空间不足");
  const lab = await pair(24983);
  const start = Date.now();
  const cpu = process.cpuUsage();
  try {
    const file = join(lab.left, "large.bin");
    const f = await fs.open(file, "wx");
    await f.truncate(size);
    for (let i = 0; i < size - 128; i += CHUNK)
      await f.write(randomBytes(128), 0, 128, i);
    await f.close();
    let previous = 0,
      offset = 0,
      restarted = false;
    const log = setInterval(() => {
      const j = lab.a.queue.jobs()[0];
      if (j)
        console.log(
          j.status,
          j.offset,
          "rss",
          process.memoryUsage().rss,
          Math.round((Date.now() - start) / 1000),
          "s",
        );
    }, 10000);
    log.unref();
    await lab.a.queue.enqueue(lab.order("large.bin"));
    if (gb === 10) {
      await until(() => lab.a.queue.jobs()[0].offset >= 3 * CHUNK, 30000);
      const id = lab.a.queue.jobs()[0].id;
      await lab.restart();
      offset = lab.b.rx.read(id, "a").offset;
      assert(offset >= 3 * CHUNK);
      restarted = true;
      console.log("restarted, receiver confirmed", offset);
    }
    await until(() => {
      const j = lab.a.queue.jobs()[0];
      if (j.status === "failed" || j.status === "offline") throw Error(j.error);
      assert(j.offset >= previous, "offset regressed");
      previous = j.offset;
      return j.status === "done";
    }, 1800000);
    clearInterval(log);
    const job = lab.a.queue.jobs()[0];
    assert.equal(job.sha, lab.b.rx.read(job.id, "a").sha);
    assert.equal((await fs.stat(join(lab.right, "large.bin"))).size, size);
    console.log(
      JSON.stringify({
        size,
        restarted,
        offset,
        sha: job.sha,
        elapsed: (Date.now() - start) / 1000,
        MBps: size / 1000 / (Date.now() - start),
        cpu: process.cpuUsage(cpu),
        usage: process.resourceUsage(),
      }),
    );
  } finally {
    await lab.close();
  }
}
stress().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
