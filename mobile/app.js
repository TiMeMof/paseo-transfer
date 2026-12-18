import { sha256 } from "@noble/hashes/sha256";
const $ = (id) => document.getElementById(id);
const note = (text, error = false) => {
  $("msg").textContent = text;
  $("msg").className = error ? "error" : "";
};
const fail = (e) => note(e.message, true);
let info,
  paused = false,
  pending = false;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const size = (n) => (n / 1048576).toFixed(1) + " MiB";
const names = {
  p2p: "公网直连",
  lan: "局域网直连",
  peer: "设备中继",
  derp: "DERP 中继",
  waiting: "正在连接",
  offline: "离线",
};
async function call(path, method = "GET", body, headers = {}) {
  const res = await fetch(path, {
    method,
    body,
    headers: { "X-Transfer": "1", ...headers },
  });
  if (!res.ok)
    throw Error(
      res.status === 423
        ? "中继暂停，请在直连恢复后重新选择原文件"
        : (await res.json()).error || res.statusText,
    );
  return res;
}
async function refresh() {
  info = await (await call("/session")).json();
  const r = info.route;
  $("route").textContent =
    names[r.kind] + (r.rtt == null ? "" : " · " + r.rtt + " ms");
  $("relay").hidden = info.allow || ["p2p", "lan"].includes(r.kind);
  $("get").hidden =
    info.mode !== "get" || (!info.allow && !["p2p", "lan"].includes(r.kind));
  if (info.mode === "get" && $("get").hidden)
    note("正在等待直连，可选择本次允许中继。");
  else if (info.mode === "get") note("");
}
function uuid() {
  const a = crypto.getRandomValues(new Uint8Array(16));
  a[6] = (a[6] & 15) | 64;
  a[8] = (a[8] & 63) | 128;
  return [...a]
    .map(
      (x, i) =>
        ([4, 6, 8, 10].includes(i) ? "-" : "") +
        x.toString(16).padStart(2, "0"),
    )
    .join("");
}
async function upload(file) {
  const dest = {
    root: info.loc.root,
    path: [info.loc.path, file.name].filter(Boolean).join("/"),
  };
  const key = JSON.stringify([
    dest,
    file.size,
    file.lastModified,
    info.conflict,
  ]);
  const id = localStorage.getItem(key) || uuid();
  localStorage.setItem(key, id);
  const meta = {
    id,
    size: file.size,
    mtime: file.lastModified,
    conflict: info.conflict,
    dest,
  };
  const tus = { "Tus-Resumable": "1.0.0" };
  const res = await call("/files", "POST", null, {
    "Upload-Metadata":
      "transfer " +
      btoa(
        String.fromCharCode(...new TextEncoder().encode(JSON.stringify(meta))),
      ),
    ...tus,
    "Upload-Length": String(file.size),
  });
  if ((await res.json()).skip) {
    localStorage.removeItem(key);
    return null;
  }
  const url = res.headers.get("Location");
  let offset = Number(
    (await call(url, "HEAD", undefined, tus)).headers.get("Upload-Offset"),
  );
  const h = sha256.create(),
    block = 8388608;
  const progress = $("progress");
  progress.hidden = false;
  progress.value = file.size ? offset / file.size : 0;
  for (let pos = 0; pos < file.size;) {
    while (
      paused ||
      (!info.allow &&
        !["p2p", "lan"].includes(info.route.kind) &&
        (!pos || info.blocked))
    ) {
      note(paused ? "已暂停" : "正在等待直连…");
      await wait(1000);
    }
    const prefix = pos < offset,
      end = Math.min(prefix ? offset : file.size, pos + block);
    const b = new Uint8Array(await file.slice(pos, end).arrayBuffer());
    h.update(b);
    if (prefix) note("校验已传部分 · " + size(end));
    else {
      note(file.name + "\n" + size(pos) + " / " + size(file.size));
      const ack = await call(url, "PATCH", b, {
        ...tus,
        "Content-Type": "application/offset+octet-stream",
        "Upload-Offset": String(pos),
      });
      offset = Number(ack.headers.get("Upload-Offset"));
      if (offset !== end) throw Error("偏移量异常");
      progress.value = offset / file.size;
    }
    pos = end;
  }
  note("正在核对 SHA-256…");
  const sha = Array.from(h.digest(), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
  const done = await (
    await call(url + "/commit", "POST", JSON.stringify({ sha }))
  ).json();
  if (done.skip) {
    localStorage.removeItem(key);
    return null;
  }
  if (done.sha !== sha) throw Error("文件校验失败");
  localStorage.removeItem(key);
  return done.final;
}
$("file").onchange = async (e) => {
  const files = Array.from(e.target.files);
  if (!files.length) return;
  $("picker").hidden = true;
  $("pause").hidden = false;
  paused = false;
  $("pause").textContent = "暂停上传";
  try {
    const sent = [],
      skipped = [];
    for (const file of files) {
      const saved = await upload(file);
      if (saved === null) skipped.push(file.name);
      else sent.push(saved);
    }
    const lines = [];
    if (sent.length)
      lines.push("已校验并保存 " + sent.length + " 个文件", ...sent);
    if (skipped.length)
      lines.push("已跳过 " + skipped.length + " 个同名文件", ...skipped);
    note(lines.join("\n"));
  } catch (e) {
    fail(e);
  } finally {
    $("file").value = "";
    $("picker").hidden = false;
    $("pause").hidden = true;
    $("progress").hidden = true;
  }
};
$("pause").onclick = () => {
  paused = !paused;
  $("pause").textContent = paused ? "继续上传" : "暂停上传";
};
$("relay").onclick = () => call("/relay", "POST").then(refresh).catch(fail);
async function run() {
  const token = location.hash.slice(1);
  if (token) {
    history.replaceState(null, "", "/");
    await call("/exchange", "POST", null, { Authorization: "Bearer " + token });
  }
  await refresh();
  const put = info.mode === "put";
  $("title").textContent = put ? "上传到电脑" : "下载到手机";
  $("caption").textContent = put ? "电脑上的目标位置" : "已选文件";
  $("path").textContent = info.loc.path || "授权目录";
  if (put)
    $("policy").textContent =
      "同名文件处理方式 · " +
      { replace: "覆盖", skip: "跳过", keep: "保留两份" }[info.conflict];
  $("send").hidden = !put;
  setInterval(async () => {
    if (!pending) {
      pending = true;
      try {
        await refresh();
      } catch (e) {
        fail(e);
      } finally {
        pending = false;
      }
    }
  }, 5000);
}
run().catch((e) => {
  $("title").textContent = "连接未完成";
  fail(e);
});
// A second link can target an already open tab on the same computer.
addEventListener("hashchange", () => {
  if (location.hash) location.reload();
});
