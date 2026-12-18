import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertPluginCompatibility } from "@getpaseo/protocol/plugin-requirements";

test("0.21.4 apps can connect to the 0.21.5 daemon", () => {
  const { id, requirements } = JSON.parse(
    readFileSync("paseo-plugin.json", "utf8"),
  );
  const check = (runtime: "app" | "daemon", version: string) =>
    assertPluginCompatibility({ id, requirements, runtime, version });

  check("app", "0.21.4");
  check("app", "0.21.5");
  check("daemon", "0.21.5");
  assert.throws(() => check("daemon", "0.21.4"), /requires Paseo/);
});
