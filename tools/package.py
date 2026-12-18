from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from hashlib import sha256

base = Path(__file__).resolve().parents[1]
out = base / "dist"
out.mkdir(exist_ok=True)
common = ["tsconfig.json", "paseo-plugin.json", "index.server.ts", "index.client.tsx", "client", "server", "shared", "assets", "OVERVIEW.md", "OVERVIEW.zh-CN.md", "README.md", "README.zh-CN.md", "THIRD_PARTY_NOTICES.txt"]
source = ["tsconfig.server.json","tools","tests","mobile","package.json","package-lock.json",".gitignore",".gitattributes"]
for name, paths in [("paseo-transfer",common),("paseo-transfer-source",common+source)]:
    file = out / (name+".zip")
    with ZipFile(file,"w",ZIP_DEFLATED) as archive:
        for relative in paths:
            path=base / relative
            for f in sorted(path.rglob("*")) if path.is_dir() else [path]:
                if f.is_file() and not f.is_symlink() and "__pycache__" not in f.parts:
                    archive.write(f, "paseo-transfer/"+f.relative_to(base).as_posix())
    with ZipFile(file) as z:
        assert z.testzip() is None
        assert all("node_modules/" not in n and ".sqlite" not in n for n in z.namelist())
        print(file,len(z.namelist()),file.stat().st_size,sha256(file.read_bytes()).hexdigest())

payload = (out / "paseo-transfer.zip").read_bytes()
script = (base / "tools/Update.ps1").read_text().replace("__PAYLOAD_SHA256__", sha256(payload).hexdigest())
update = out / "Paseo-Transfer-Home.zip"
with ZipFile(update, "w", ZIP_DEFLATED) as z:
    z.write(base / "tools/Update.cmd", "Update.cmd")
    z.writestr("Update.ps1", script.replace("\n","\r\n").encode("utf-8-sig"))
    z.writestr("paseo-transfer.zip", payload)
with ZipFile(update) as z:
    assert z.testzip() is None
    print(update, update.stat().st_size, sha256(update.read_bytes()).hexdigest())
