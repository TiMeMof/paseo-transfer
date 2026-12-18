# Paseo Transfer

[简体中文](README.zh-CN.md) · [Setup and permissions](OVERVIEW.md)

Browse two computers side by side, copy files or folders over Tailscale and verify the result with SHA-256. Transfers run on the computers, so you can close the Paseo screen after starting a job. A one-time link lets a phone upload files or download a single file.

![Selecting a folder and a file to copy from Studio to Laptop](assets/files-en.png)

## Run from a local folder

Use Paseo daemon 0.21.5 or newer and app 0.21.4 or newer. The daemon needs a Node.js runtime with `node:sqlite`. Development uses Node.js 22.22.2. Install Tailscale on both computers and sign in with the same account. The plugin calls the Tailscale CLI and listens on the Tailscale IPv4 address, TCP port 24821.

Paseo plugins run without a sandbox. Review the code and [access rules](OVERVIEW.md#who-can-access-files) before enabling plugins in Settings. On each computer, keep the extracted project at a fixed path. Run the following commands from the folder containing `paseo-plugin.json`.

**Linux**

```sh
paseo plugin install "$PWD" --id paseo-transfer
paseo plugin ls paseo-transfer
```

**Windows PowerShell**

```powershell
paseo plugin install $PWD.Path --id paseo-transfer
paseo plugin ls paseo-transfer
```

If you already installed this directory, run `paseo plugin reload paseo-transfer` after updating it. The phone page is bundled in `server/site.ts`. The daemon needs no package installation or build command.

1. In **File transfer → Devices**, share an existing source folder as read only. On the receiving computer, grant write access to a dedicated inbox. Any unblocked computer on your Tailscale account can use these grants.
2. In **Files**, open the shared folders on opposite sides, select items and choose the copy direction.
3. In **Transfers**, check the destination and digest. To stop sharing, choose **Stop sharing** for the folder in **Devices**. Check inherited access if you also shared your home folder.

![The Transfers view after verification](assets/transfers-en.png)

## Agent tools

In a foreground Paseo chat, ask “Copy the project ZIP to Downloads on my Windows laptop and verify it.” Use a provider with Paseo tools enabled. After updating the plugin, use a new chat or send the next prompt when the current session is idle. See [what the provider can see](OVERVIEW.md#ask-an-agent-to-copy-files).

| Tool | Result |
| --- | --- |
| `transfer_devices` | Current computer ID and permitted computers with their online status |
| `transfer_list` | Shares or entries in one directory, with a name filter and pages of 50 |
| `transfer_copy` | Queued count and batch ID on senders running 0.2.0 or later |
| `transfer_status` | Batch totals, actual destination paths and verified file digests |

A queued job continues when the tool call ends. Use the sending computer ID and batch ID to check it. The tools follow the initiating host’s saved choice for duplicate files. The initial default is **Replace**. Protected paths remain excluded from recursive copies. Use the Paseo UI to manage permissions and phone links.

## Development

```sh
npm ci
npm run build:mobile
npm run check
npm run test:mobile
```

The tests use temporary folders and loopback peers with simulated Tailscale identities. The phone test deliberately interrupts a request to check upload resumption. It needs Chrome. Set `CHROME` to override the executable path.

To test the Paseo screen, run a local daemon on port 6767 with this directory installed and reloaded. Set `PASEO_WEB_UI_DIST_DIR` to the official web client directory if the CLI is installed elsewhere. Run the following commands one at a time.

```sh
npm run test:ui:copy
npm run screenshots
```

The first command checks permissions, selection, drag and drop, copies and verification. The second captures the English and Simplified Chinese screens in `assets/`. Both use temporary browser contexts and route Transfer requests to a local test pair. Screenshots use sample names, paths and capacities. Review the crop and contents before publication.

For Git distribution, keep the generated phone page, both overviews and all four screenshots in the checkout. The package is private on npm. Run `python3 tools/package.py` to create local ZIP archives in `dist/`. The source for the bundled phone page is in `mobile/`. See [third-party notices](THIRD_PARTY_NOTICES.txt).
