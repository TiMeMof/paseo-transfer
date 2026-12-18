import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { transfer } from "./shared/rpc";
import { Service } from "./server/service";
import { attachTransferTools } from "./server/agent-tools";
import { tailscale } from "./server/network";
export default function contribute(server: PluginServerContext) {
  const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
  const service = new Service(
    join(home, "plugin-data", "paseo-transfer"),
    tailscale,
    async (j) => {
      await server.notifications.send({
        title: j.status === "done" ? "文件传输完成" : "文件传输失败",
        body: j.src.path + (j.error ? " · " + j.error : ""),
        key: j.id,
        open: { type: "screen", screenId: "transfer", params: { tab: "jobs" } },
      });
    },
  );
  server.handle(transfer, (c) => service.execute(c));
  server.addHook("agent.open.before", async ({ request }) =>
    attachTransferTools(service, request),
  );
  void service.start();
  return () => service.close();
}
