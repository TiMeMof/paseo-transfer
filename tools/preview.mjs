import { chromium } from "playwright-core";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const screenshots = process.argv.includes("--screenshots");
const zh = process.argv.includes("--zh");
const locale = zh ? "zh-CN" : "en";
const files = zh ? "文件" : "Files";
const devices = zh ? "设备" : "Devices";
const tasks = zh ? "传输" : "Transfers";
let lab;
const dir =
  process.env.PASEO_WEB_UI_DIST_DIR ||
  join(
    homedir(),
    ".local/lib/node_modules/@getpaseo/cli/node_modules/@getpaseo/server/dist/server/web-ui",
  );
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  headless: true,
});
try {
  const page = await browser.newPage({
    locale,
    viewport: { width: 1360, height: 850 },
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => console.error(e.message.slice(0, 180)));
  page.on("console", (m) => {
    if (m.type() === "error")
      console.log(m.text().split("http")[0].slice(0, 145));
  });
  const origin = "http://localhost:6767";
  await page.context().grantPermissions(["local-network-access"], { origin });
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== origin) return route.abort();
    const file = resolve(
      dir,
      "." + (u.pathname === "/" ? "/index.html" : u.pathname),
    );
    if (file.startsWith(dir + "/") && existsSync(file))
      return route.fulfill({ path: file });
    return route.continue();
  });
  if (screenshots || process.argv.includes("--test-copy")) {
    // Supply this plugin's requests from a temporary pair. The test uses temporary roots only.
    const { pair } = await import("../tests/pair.ts");
    lab = await pair(24985);
    lab.nodes[0].name = "Studio";
    lab.nodes[1].name = "Laptop";
    lab.nodes[2].name = "Pixel";
    if (screenshots) {
      await mkdir("assets", { recursive: true });
      await mkdir(join(lab.left, "Field notes"));
      await mkdir(join(lab.left, "Photos"));
      await mkdir(join(lab.right, "Archive"));
      await mkdir(join(lab.right, "Drafts"));
      await writeFile(
        join(lab.right, "Trip itinerary.pdf"),
        Buffer.alloc(140298),
      );
      await writeFile(
        join(lab.left, "Field notes", "Locations.csv"),
        Buffer.alloc(9826),
      );
      await writeFile(join(lab.left, "Map.png"), Buffer.alloc(1352210));
      await writeFile(join(lab.left, "Sunrise.jpg"), Buffer.alloc(3298919));
      await writeFile(join(lab.left, "Trip report.pdf"), Buffer.alloc(529420));
    } else {
      lab.nodes.push({
        ...lab.nodes[2],
        id: "p2",
        name: "Tablet",
        ip: "127.0.0.4",
      });
      await lab.a.mon.refresh();
      await mkdir(join(lab.left, "项目"));
      await writeFile(join(lab.right, "报告.txt"), "original");
      await writeFile(join(lab.left, "项目", "数据.txt"), "recursive");
      await writeFile(join(lab.left, "报告.txt"), "report");
      await writeFile(join(lab.left, "拖放.txt"), "dragged");
    }
    await page.routeWebSocket("**/*", (ws) => {
      const remote = ws.connectToServer();
      ws.onMessage(async (data) => {
        if (
          typeof data !== "string" ||
          !data.includes("plugin.rpc.invoke.request")
        )
          return remote.send(data);
        const { message } = JSON.parse(data);
        if (message?.pluginId !== "paseo-transfer") return remote.send(data);
        assert.equal(message.method, "transfer");
        const output = await lab.a.execute(message.input);
        if (screenshots && message.input.op === "list") {
          for (const root of output.roots) {
            root.dir =
              root.dir === lab.left ? "/Studio/Projects" : "/Laptop/Inbox";
            root.free =
              (root.dir === "/Studio/Projects" ? 124 : 78) * 1024 ** 3;
          }
        }
        ws.send(
          JSON.stringify({
            type: "session",
            message: {
              type: "plugin.rpc.invoke.response",
              payload: { requestId: message.requestId, output },
            },
          }),
        );
      });
    });
  }
  await page.goto(origin + "/");
  await page.waitForTimeout(4800);

  const overlay = page.locator("#overlay-root");
  for (let i = 0; i < 16; i++) {
    const msg = await overlay.innerText();
    if (
      !msg.includes(
        zh ? "允许在此应用中运行此插件？" : "Allow plugin in this app?",
      )
    )
      break;
    const allow = msg.includes("(paseo-transfer)");
    await overlay
      .getByText(
        allow ? (zh ? "允许" : "Allow") : zh ? "不允许" : "Don't allow",
        { exact: true },
      )
      .first()
      .click();
    await page.waitForTimeout(285);
  }
  await page.waitForTimeout(1900);
  console.log(
    "plugin entry count",
    await page
      .getByText(zh ? "文件传输" : "File transfer", { exact: true })
      .count(),
    await page.getByLabel(zh ? "文件传输" : "File transfer").count(),
  );
  await page.getByTestId("plugin-sidebar-paseo-transfer-transfer").click();
  await page.getByText(files, { exact: true }).first().waitFor();
  await page.waitForTimeout(1250);
  const clip = { x: 320, y: 0, width: 1040, height: 850 };
  const label = (text) => page.getByText(text, { exact: true });
  if (screenshots) {
    await label("/Studio/Projects").click();
    await label("/Laptop/Inbox").click();
    await label("Trip itinerary.pdf").waitFor();
    await label("Trip report.pdf").click();
    await page.getByRole("checkbox").first().click();
    await page.getByText(zh ? /已选 2 项/ : /2 selected/).waitFor();
    await page.mouse.move(0, 0);
    await page.screenshot({
      path: "assets/files-" + locale + ".png",
      clip: { ...clip, height: 725 },
    });
    await label(zh ? "拷贝到 Laptop" : "Copy to Laptop").click();
    await label(tasks).first().click();
    await page
      .getByText(zh ? /SHA-256 已校验/ : /SHA-256 verified/)
      .nth(1)
      .waitFor();
    await page.screenshot({
      path: "assets/transfers-" + locale + ".png",
      clip: { ...clip, height: 540 },
    });
  } else if (lab) {
    const { until } = await import("../tests/pair.ts");
    const selected = (name) =>
      page.getByRole("radio", { name, exact: true, checked: true }).waitFor();
    await selected("Replace");
    await label(tasks).first().click();
    await label("No transfers yet").waitFor();
    await label(devices).first().click();
    await label("Transfer connected").waitFor();
    assert.equal(await page.getByText(/Pairing code/).count(), 0);
    await page.getByRole("radio", { name: "Read and write" }).last().click();
    await label("Use home folder").click();
    await until(() => lab.a.preferences.writable === true);
    assert.equal(
      await page
        .getByPlaceholder("Absolute path on this computer")
        .inputValue(),
      lab.a.files.access.home,
    );
    assert.equal((await lab.a.files.list()).roots.length, 1);
    await page.screenshot({ path: "/tmp/paseo-transfer-home.png", clip });
    await label("Block device").first().click();
    await label("Blocked").first().waitFor();
    assert.equal(lab.a.mon.role("b"), "blocked");
    await label("Unblock").click();
    await label("Transfer connected").waitFor();
    await label(files).first().click();
    await label(lab.left).click();
    await label("报告.txt").dragTo(label(lab.right));
    await label("Choose a writable folder on the other device.").waitFor();
    assert.equal(lab.a.queue.jobs().length, 0);
    await label(lab.right).click();
    await label("报告.txt").first().click();
    await page.getByRole("checkbox").first().click();
    await page.getByText(/2 selected/).waitFor();
    await page.screenshot({ path: "/tmp/paseo-transfer-lab.png", clip });
    await page.getByText(/^Copy to /).first().click();
    await until(
      () => lab.a.queue.jobs().filter((j) => j.status === "done").length === 3,
    );
    assert.equal(
      await readFile(join(lab.right, "项目", "数据.txt"), "utf8"),
      "recursive",
    );
    assert.equal(await readFile(join(lab.right, "报告.txt"), "utf8"), "report");
    assert.equal(
      lab.a.queue.jobs().every((job) => job.conflict === "replace"),
      true,
    );
    const reportRows = page
      .locator('[draggable="true"]')
      .filter({ has: label("报告.txt") });
    await reportRows.nth(1).waitFor();
    await label("拖放.txt").dragTo(reportRows.nth(1));
    await until(
      () => lab.a.queue.jobs().filter((j) => j.status === "done").length === 4,
    );
    assert.equal(
      await readFile(join(lab.right, "拖放.txt"), "utf8"),
      "dragged",
    );
    await label(tasks).first().click();
    await page
      .getByText(/SHA-256 verified/)
      .first()
      .waitFor();
    await page.screenshot({ path: "/tmp/paseo-transfer-tasks.png", clip });
    console.log(
      "Paseo list, multi-select, folder, copy, drag and SHA notice: OK",
    );
    await label(files).first().click();
    await label("Keep both").click();
    await label("Skip").click();
    await label("Tablet").click();
    const pickers = page.getByRole("button", { name: "Switch device" });
    await pickers.first().click();
    await page.getByRole("radio", { name: "Laptop" }).click();
    await pickers.last().click();
    await page.getByRole("radio", { name: "Studio" }).click();
    await label(devices).first().click();
    await page
      .getByRole("radio", { name: "Read and write", checked: true })
      .last()
      .waitFor();
    await until(() => lab.a.preferences.tab === "devices");
    assert.deepEqual(lab.a.preferences, {
      conflict: "skip",
      tab: "devices",
      left: "b",
      right: "a",
      phone: "p2",
      writable: true,
    });
    await page.goto(origin + "/");
    await page.getByTestId("plugin-sidebar-paseo-transfer-transfer").click();
    await page.getByRole("tab", { name: "Devices", selected: true }).waitFor();
    await page
      .getByRole("radio", { name: "Read and write", checked: true })
      .last()
      .waitFor();
    await label(files).first().click();
    await selected("Skip");
    await selected("Tablet");
    const restored = page.getByRole("button", { name: "Switch device" });
    await restored.first().getByText("Laptop", { exact: true }).waitFor();
    await restored.last().getByText("Studio", { exact: true }).waitFor();
    await label(lab.right).click();
    await label(lab.left).click();
    await label("报告.txt").nth(1).click();
    await label("Copy to Laptop").click();
    await until(() => lab.a.queue.jobs().some((j) => j.status === "skipped"));
    console.log(
      "Restored page, both computers, phone, permissions and conflict policy after browser reload: OK",
    );
  } else {
    await page.screenshot({ path: "/tmp/paseo-transfer-screen.png", clip });
    await page.getByText(devices, { exact: true }).first().click();
    await page
      .getByText("Shared folders", { exact: true })
      .first()
      .waitFor();
    assert.equal(await page.getByText(/Pairing code/).count(), 0);
    console.log(
      "devices view",
      await page.getByText("Tailscale devices", { exact: true }).count(),
    );
    await page
      .getByRole("tab", { name: /^Transfers/ })
      .first()
      .click();
    await page.getByTestId("transfer-jobs").waitFor();
  }
  await page.getByText(files, { exact: true }).first().click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(1100);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - innerWidth,
  );
  assert.equal(overflow, 0, "窄屏出现水平溢出");
  console.log("mobile overflow", overflow);
  if (lab && !screenshots) {
    await page.getByText(devices, { exact: true }).first().click();
    await page.getByText("Use home folder", { exact: true }).click();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
      0,
    );
    await page.screenshot({ path: "/tmp/paseo-transfer-home-compact.png" });
    await page.getByText(files, { exact: true }).first().click();
  }
  await page.screenshot({
    path: lab
      ? "/tmp/paseo-transfer-lab-compact.png"
      : "/tmp/paseo-transfer-compact.png",
  });
} finally {
  await browser.close();
  if (lab) await lab.close();
}
