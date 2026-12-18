import * as http from "node:http";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import { once } from "node:events";
import { check } from "./files";
export const secret = () => randomBytes(32).toString("base64url");
export type Req = http.IncomingMessage;
export type Res = http.ServerResponse;
export async function json(req: Req) {
  let len = 0;
  const parts = [];
  for await (const b of req) {
    len += b.length;
    check(len <= 1024 * 1024, "请求过大");
    parts.push(b);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}
export function reply(res: Res, body: unknown = {}, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}
export function request(
  ip: string,
  localAddress: string,
  port: number,
  method: string,
  path: string,
  payload?: unknown,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
  agent: http.Agent | false = false,
) {
  return new Promise<{ body: any; headers: http.IncomingHttpHeaders }>(
    (resolve, reject) => {
      const data = Buffer.isBuffer(payload)
        ? payload
        : payload !== undefined
          ? Buffer.from(JSON.stringify(payload))
          : undefined;
      const req = http.request(
        {
          agent,
          host: ip,
          port,
          localAddress,
          path,
          method,
          signal,
          headers: {
            "content-type": "application/json",
            "content-length": String(data?.length ?? 0),
            ...headers,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (b) => chunks.push(b));
          res.on("error", reject);
          res.on("end", () => {
            const raw = Buffer.concat(chunks).toString();
            try {
              const body = raw ? JSON.parse(raw) : {};
              if (res.statusCode! >= 400)
                reject(Error(body.error || "HTTP " + res.statusCode));
              else resolve({ body, headers: res.headers });
            } catch (e) {
              reject(e);
            }
          });
        },
      );
      req.setTimeout(path.endsWith("/commit") ? 3600000 : 90000, () =>
        req.destroy(Object.assign(Error("传输超时"), { code: "ETIMEDOUT" })),
      );
      req.on("error", reject);
      req.end(data);
    },
  );
}
export async function download(
  req: Req,
  res: Res,
  p: string,
  before: () => Promise<void>,
) {
  const s = await stat(p);
  check(s.isFile(), "请选择文件");
  const tag = '"' + s.size + "-" + Math.round(s.mtimeMs) + '"';
  res.setHeader("ETag", tag);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader(
    "Content-Disposition",
    "attachment; filename*=UTF-8''" +
      encodeURIComponent(basename(p)).replace(/'/g, "%27"),
  );
  const range =
    req.headers["if-range"] && req.headers["if-range"] !== tag
      ? null
      : req.headers.range;
  let start = 0,
    end = s.size - 1;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m && m[1]) {
      start = Number(m[1]);
      if (m[2]) end = Math.min(end, Number(m[2]));
    } else if (m && m[2]) start = Math.max(0, s.size - Number(m[2]));
    else start = s.size;
    if (start > end) {
      res.writeHead(416, { "Content-Range": "bytes */" + s.size });
      res.end();
      return;
    }
    res.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + s.size);
    res.statusCode = 206;
  }
  res.setHeader("Content-Length", end - start + 1);
  if (req.method === "HEAD" || !s.size) {
    res.end();
    return;
  }
  const stream = createReadStream(p, { start, end, highWaterMark: 512 * 1024 });
  const ac = new AbortController();
  res.once("close", () => {
    ac.abort();
    stream.destroy();
  });
  for await (const buf of stream) {
    await before();
    if (!res.write(buf)) await once(res, "drain", { signal: ac.signal });
  }
  res.end();
}
