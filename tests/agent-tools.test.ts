import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  AgentToolContext,
  PluginSessionOpenRequest,
} from "@getpaseo/plugin/server";
import { attachTransferTools } from "../server/agent-tools";
import { pair, until } from "./pair";
import type { Service } from "../server/service";
import { command } from "../shared/model";

const request: PluginSessionOpenRequest = {
  agentId: "test",
  workspaceId: null,
  provider: "codex",
  cwd: ".",
  reason: "create",
  purpose: "interactive",
  title: null,
  background: false,
  labels: {},
  metadata: {},
  capabilities: {
    tools: true,
    disabledTools: [],
    appendSystemPrompt: false,
    mcpServers: false,
  },
  tools: [],
  env: {},
  mcpServers: {},
};

function caller(service: Service) {
  const { tools } = attachTransferTools(service, request)!;
  return async (
    name: string,
    input: unknown,
    signal = new AbortController().signal,
  ) => {
    const tool = tools.find((t) => t.name === name)!;
    const result = await tool.execute(await tool.input.parseAsync(input), {
      signal,
    } as AgentToolContext);
    return result.structuredContent as any;
  };
}

test("foreground tool registration respects provider gates", async (t) => {
  const x = await pair(24988);
  t.after(() => x.close());
  const attach = (overrides: Partial<PluginSessionOpenRequest>) =>
    attachTransferTools(x.a, { ...request, ...overrides });
  assert.equal(attach({ background: true }), undefined);
  assert.equal(attach({ purpose: "history" }), undefined);
  assert.equal(
    attach({ capabilities: { ...request.capabilities, tools: false } }),
    undefined,
  );
  const allowed = attach({
    capabilities: { ...request.capabilities, disabledTools: ["transfer_copy"] },
  })!;
  assert.deepEqual(
    allowed.tools.map((t) => t.name),
    ["transfer_devices", "transfer_list", "transfer_status"],
  );
  assert.equal(attach({})!.tools.length, 4);
  assert.deepEqual(request.tools, []);
});

test("tools discover shares, filter entries and page results without exposing unrelated state", async (t) => {
  const x = await pair(24988);
  t.after(() => x.close());
  const call = caller(x.a);
  const devices = await call("transfer_devices", {});
  assert.equal(devices.self, "a");
  assert.deepEqual(
    devices.computers.map((d: { id: string }) => d.id),
    ["a", "b"],
  );
  assert.deepEqual(Object.keys(devices.computers[0]).sort(), [
    "id",
    "name",
    "online",
    "os",
  ]);
  assert.ok(
    !("home" in devices || "jobs" in devices || "favorites" in devices),
  );
  const roots = await call("transfer_list", { host: "b" });
  assert.equal(roots.items[0].id, x.dst);
  await writeFile(join(x.right, ".env"), "secret");
  for (let i = 0; i < 51; i++)
    await writeFile(join(x.right, "file" + i + ".TXT"), "");
  const input = { host: "b", location: { root: x.dst, path: "" } };
  const first = await call("transfer_list", input);
  assert.equal(first.writable, true);
  assert.equal(first.total, 51);
  assert.equal(first.items.length, 50);
  const next = await call("transfer_list", {
    ...input,
    offset: first.nextOffset,
  });
  assert.equal(next.nextOffset, null);
  assert.equal(next.items.length, 1);
  assert.equal(
    (await call("transfer_list", { ...input, filter: "FILE0.txt" })).total,
    1,
  );
  await x.a.execute({ op: "block", id: "b", blocked: true });
  assert.equal((await call("transfer_devices", {})).computers.length, 1);
  await assert.rejects(call("transfer_list", { host: "b" }), /Tailscale/);
});

test("remote sender tracks nested copies, keeps duplicates and verifies exact batches after restart", async (t) => {
  const x = await pair(24988);
  t.after(() => x.close());
  const call = caller(x.b);
  const content = "samples";
  await mkdir(join(x.left, "记录"));
  await writeFile(join(x.left, "记录", "report.txt"), content);
  await writeFile(join(x.left, "记录", ".env"), "private");
  const input = {
    from: "a",
    to: "b",
    items: [{ root: x.src, path: "记录" }],
    destination: { root: x.dst, path: "" },
  };
  const first = await call("transfer_copy", input);
  assert.equal(first.queued, 2);
  await until(() => x.a.queue.jobs().every((j) => j.status === "done"));
  await x.b.execute({ op: "preferences", patch: { conflict: "keep" } });
  const second = await call("transfer_copy", input);
  assert.notEqual(second.batchId, first.batchId);
  await until(() => x.a.queue.jobs().every((j) => j.status === "done"));
  assert.equal(
    await readFile(join(x.right, "记录", "report (1).txt"), "utf8"),
    content,
  );
  await x.restart();
  const restored = caller(x.b);
  for (const [receipt, name] of [
    [first, "report.txt"],
    [second, "report (1).txt"],
  ]) {
    const status = await restored("transfer_status", {
      from: "a",
      batchId: receipt.batchId,
    });
    assert.equal(status.allDone, true);
    assert.deepEqual(status.counts, { done: 2 });
    assert.equal(status.total, 2);
    const file = status.items.find((j: { directory: boolean }) => !j.directory);
    assert.equal(file.destination.path, "记录/" + name);
    assert.equal(
      file.sha256,
      createHash("sha256").update(content).digest("hex"),
    );
  }
  await assert.rejects(
    restored("transfer_status", { from: "a", batchId: randomUUID() }),
    /No matching/,
  );
  assert.equal(
    await x.a.execute({ op: "start", host: "a", order: x.order("记录") }),
    2,
  );
  await until(() => x.a.queue.jobs().every((j) => j.status === "done"));
});

test("local tool copy enforces existing grants, path protection and cancellation before queueing", async (t) => {
  const x = await pair(24988);
  t.after(() => x.close());
  const call = caller(x.a);
  await writeFile(join(x.left, "ok"), "ok");
  await writeFile(join(x.left, ".env"), "private");
  const input = {
    from: "a",
    to: "b",
    items: [{ root: x.src, path: "ok" }],
    destination: { root: x.dst, path: "" },
  };
  await assert.rejects(call("transfer_copy", input, AbortSignal.abort()), {
    name: "AbortError",
  });
  await assert.rejects(
    call("transfer_copy", { ...input, to: "a" }),
    /different/,
  );
  for (const path of ["", ".env", "../ok", "/etc/passwd"]) {
    await assert.rejects(
      call("transfer_copy", {
        ...input,
        items: [...input.items, { root: x.src, path }],
      }),
    );
  }
  await x.b.files.grant(x.right, false);
  await assert.rejects(call("transfer_copy", input), /writable/);
  assert.equal(x.a.queue.jobs().length, 0);
  await x.b.files.grant(x.right, true);
  const receipt = await call("transfer_copy", input);
  await until(() => x.a.queue.jobs()[0].status === "done");
  const status = await call("transfer_status", {
    from: "a",
    batchId: receipt.batchId,
  });
  assert.equal(status.allDone, true);
  assert.equal(status.items[0].bytes, 2);
  await x.a.execute({ op: "unroot", id: x.src });
  await assert.rejects(call("transfer_copy", input), /撤销/);
  assert.equal(x.a.queue.jobs().length, 1);
});

test("legacy count response reports queued without retrying or claiming verification", async (t) => {
  const x = await pair(24988);
  t.after(() => x.close());
  await writeFile(join(x.left, "one"), "one");
  const original = x.a.execute.bind(x.a);
  x.a.execute = async (c, origin) =>
    original(command.parse({ ...c, tracked: undefined }), origin);
  const result = await caller(x.b)("transfer_copy", {
    from: "a",
    to: "b",
    items: [{ root: x.src, path: "one" }],
    destination: { root: x.dst, path: "" },
  });
  assert.equal(result.queued, 1);
  assert.equal(result.batchId, undefined);
  assert.match(result.notice, /Do not send again/);
  await until(() => x.a.queue.jobs()[0].status === "done");
  assert.equal(x.a.queue.jobs().length, 1);
});

test("host preferences survive restarts and control agent replace, skip and keep", async (t) => {
  const x = await pair(24988);
  t.after(() => x.close());
  const input = {
    from: "a",
    to: "b",
    items: [{ root: x.src, path: "note.txt" }],
    destination: { root: x.dst, path: "" },
  };
  const file = join(x.right, "note.txt");
  await writeFile(file, "old");
  const copy = async () => {
    const call = caller(x.a);
    const receipt = await call("transfer_copy", input);
    await until(() =>
      x.a.queue
        .jobs()
        .some(
          (j) =>
            j.batchId === receipt.batchId &&
            ["done", "skipped"].includes(j.status),
        ),
    );
    return (
      await call("transfer_status", { from: "a", batchId: receipt.batchId })
    ).items[0].status;
  };
  await writeFile(join(x.left, "note.txt"), "new");
  assert.equal(await copy(), "done");
  assert.equal(await readFile(file, "utf8"), "new");
  const saved = {
    tab: "devices",
    left: "b",
    right: "a",
    phone: "m",
    writable: true,
  };
  await x.a.execute(command.parse({ op: "preferences", patch: saved }));
  await x.a.execute({ op: "preferences", patch: { conflict: "skip" } });
  await assert.rejects(
    x.a.execute({ op: "preferences", patch: { conflict: "replace" } }, "b"),
    /未授权/,
  );
  await x.restart();
  assert.deepEqual(await x.a.execute({ op: "preferences" }), {
    ...saved,
    conflict: "skip",
  });
  assert.equal(x.b.preferences.conflict, "replace");
  await writeFile(join(x.left, "note.txt"), "last");
  assert.equal(await copy(), "skipped");
  assert.equal(await readFile(file, "utf8"), "new");
  await x.a.execute({ op: "preferences", patch: { conflict: "keep" } });
  assert.equal(await copy(), "done");
  assert.equal(await readFile(join(x.right, "note (1).txt"), "utf8"), "last");
});
