# Paseo Transfer

[English](README.md) · [使用说明及权限边界](OVERVIEW.zh-CN.md)

两台电脑登录相同的 Tailscale 账号，并在两端安装新版。原来安装过的电脑可将新版解压到原插件目录，执行 `paseo plugin reload paseo-transfer`。每台电脑仍需自行选择共享目录。

「设备管理 → 填入主目录」只会填入当前电脑的用户目录，保留上次的权限选择，首次默认为只读。点击「授权目录」才会共享。单独授权的子目录保留自己的权限，保护规则见[共享主目录](OVERVIEW.zh-CN.md#共享主目录)。

![选择文件与目录](assets/files-zh-CN.png)

![在传输任务中核对 SHA-256](assets/transfers-zh-CN.png)

## Windows 安装

将 ZIP 解压至固定目录。在包含 paseo-plugin.json 的文件夹中打开 PowerShell，确认 Paseo 已启用插件。执行下列命令。

```powershell
paseo plugin install $PWD.Path --id paseo-transfer
paseo plugin ls paseo-transfer
```

如果桌面版没有将 paseo 加入 PATH，可使用该安装目录 resources\bin 中的 paseo.cmd。安装到与实际使用的 Paseo 运行实例一致的 home。安装后在设备管理检查监听地址。不要移动已安装的源目录。

## Linux 安装

在解压目录中执行以下命令。

```bash
paseo plugin install "$PWD" --id paseo-transfer
paseo plugin ls paseo-transfer
```

源码更新后执行 `paseo plugin reload paseo-transfer`。安装包已包含生成的手机端页面，运行时不用安装 npm 依赖。卸载用 `paseo plugin remove paseo-transfer`，共享目录内的文件不会删除。

## AI 助手传输

在允许 Paseo 工具的前台对话里输入或口述「把这个项目的压缩包传到 Windows 笔记本的下载目录，传完核对结果」。更新后可新开对话，或等当前会话空闲再发送下一条消息。

助手通过 `transfer_devices` 查电脑，通过 `transfer_list` 查共享目录和文件，调用 `transfer_copy` 提交复制，再用 `transfer_status` 查询批次、最终路径和 SHA-256。同名文件默认覆盖，也可在文件管理中选择「保留两份」或「跳过」。助手沿用发起端上次保存的选择，目录合并。发送端需要 0.2.0 或更高版本才能返回批次号。旧发送端已入队时请在界面查看结果，避免重复发送。

[工具权限及 AI 服务商可见的数据](OVERVIEW.zh-CN.md#让-ai-助手传文件)

## 开发验证

```bash
npm ci
npm run build:mobile
npm run check
npm run test:mobile
npm run test:ui
npm run test:ui:copy
npm run screenshots
npm run test:load -- 10
```

- npm run check 运行类型检查和两个隔离的本地传输实例。使用回环地址和模拟的 Tailscale 状态，不修改真实设备的授权。
- test:mobile 需要 Chrome。可用 CHROME 指定可执行文件。主动中断第二个 PATCH 以验证续传，日志中的这次 ERR_FAILED 是预期行为。
- test:ui 在临时的 Chrome 上下文中加载本机 Paseo 官方 Web 客户端。需要本机 6767 正在运行以及已安装插件，可通过 PASEO_WEB_UI_DIST_DIR 指定 Web 资源目录。此用例读取当前主机的界面，空任务列表在隔离测试中验证。
- test:ui:copy 在临时浏览器中让 Transfer 界面连接到两个隔离的回环测试服务，验证多选、文件夹、按钮复制、拖拽、校验结果。测试目录会自动清理。
- screenshots 和 test:ui:copy 共用同一个测试端口，请依次执行。截图使用示例数据，输出至 assets/。发布前检查截取范围和内容。
- test:load 参数以十进制 GB 计，10 会重启双方，100 会写入完整的 100 GB 临时目标文件。使用块内有随机标记的稀疏源文件，接收端写入全部数据并读盘算哈希。测试通过或抛错退出时仅删除此次新建的临时目录。测试输出记录时间、进程 CPU 和最大驻留内存。结果仅说明同机数据链路。
- 验收跨网性能时在同一条 Tailscale 路径、同方向、相同网络条件下，用 iperf3 测基准，再传实际文件。将持续阶段文件字节每秒乘 8 后除以基准 bit/s，目标至少 80%。在各端分别记录磁盘速度、CPU 和内存。切换网络并检查暂停、恢复和允许中继。客户端上的「测试速度」只发送 8 MiB 临时数据，未写盘，不作为性能验收基准。
