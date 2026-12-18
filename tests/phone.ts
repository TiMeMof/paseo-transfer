import { chromium } from "playwright-core";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { pair } from "./pair";
import assert from "node:assert/strict";
async function main() {
  const x = await pair(24984);
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || "/usr/bin/google-chrome",
    headless: true,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    page.setDefaultTimeout(18000);
    const httpErrors: string[] = [];
    page.on("response", (res) => {
      if (res.status() >= 400)
        httpErrors.push(res.status() + " " + new URL(res.url()).pathname);
    });
    page.on("pageerror", (e) => console.error(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") console.error(msg.text().slice(0, 120));
    });
    x.nodes[0].os = "iOS";
    await x.b.mon.refresh();
    const ticket = async (mode: "put" | "get", file = "") =>
      x.b.execute({
        op: "link",
        mode,
        host: "b",
        phone: "a",
        loc: { root: x.dst, path: file },
      });
    await page.goto(await ticket("put"));
    await page.locator("#picker").waitFor();
    assert.equal(
      await page.evaluate("document.documentElement.scrollWidth <= innerWidth"),
      true,
    );
    await page.screenshot({ path: "/tmp/paseo-transfer-mobile.png" });
    const data = randomBytes(17 * 1024 * 1024 + 27),
      name = "模型-测试.bin";
    const local = join(x.left, name);
    await fs.writeFile(local, data);
    let chunks = 0;
    await page.route("**/files/*", (route) => {
      if (route.request().method() === "PATCH" && ++chunks === 2)
        return route.abort();
      return route.continue();
    });
    await page.locator("#file").setInputFiles(local);
    await page.locator("#msg.error").waitFor();
    assert.equal(chunks, 2);
    const parts = await fs.readdir(x.right);
    assert.equal((await fs.stat(join(x.right, parts[0]))).size, 8388608);
    await page.reload();
    await page.locator("#picker").waitFor();
    await page.locator("#file").setInputFiles(local);
    await page.getByText(/已校验并保存/).waitFor();
    assert.equal(chunks, 4);
    assert.ok(data.equals(await fs.readFile(join(x.right, name))));
    const duplicate = join(x.left, "report.txt");
    const output = join(x.right, "report.txt");
    await fs.writeFile(duplicate, "new");
    await fs.writeFile(output, "old");
    await page.getByText("同名文件处理方式 · 覆盖").waitFor();
    await page.locator("#file").setInputFiles(duplicate);
    await page.getByText(/已校验并保存 1 个文件.*report.txt/s).waitFor();
    assert.equal(await fs.readFile(output, "utf8"), "new");
    await fs.writeFile(duplicate, "copy");
    await x.b.execute({ op: "preferences", patch: { conflict: "skip" } });
    await page.goto(await ticket("put"));
    await page.getByText("同名文件处理方式 · 跳过").waitFor();
    await page.locator("#file").setInputFiles(duplicate);
    await page.getByText(/已跳过 1 个同名文件/).waitFor();
    assert.equal(await fs.readFile(output, "utf8"), "new");
    await x.b.execute({ op: "preferences", patch: { conflict: "keep" } });
    await page.goto(await ticket("put"));
    await page.getByText("同名文件处理方式 · 保留两份").waitFor();
    await page.locator("#file").setInputFiles(duplicate);
    await page.getByText(/已校验并保存/).waitFor();
    assert.equal(
      await fs.readFile(join(x.right, "report (1).txt"), "utf8"),
      "copy",
    );
    console.log("Phone replace, skip and keep: OK");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(await ticket("get", name));
    await page.locator("#get").waitFor();
    await page.screenshot({ path: "/tmp/paseo-transfer-mobile-dark.png" });
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#get").click(),
    ]);
    assert.equal(dl.suggestedFilename(), name);
    assert.ok(data.equals(await fs.readFile(await dl.path())));
    assert.deepEqual(httpErrors, []);
    console.log(
      "Chromium mobile upload, interrupted PATCH, resume, SHA-256, streamed download: OK",
    );
  } finally {
    await browser.close();
    await x.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
