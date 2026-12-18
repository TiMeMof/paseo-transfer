# Paseo Transfer

Copy files and folders between Windows and Linux computers on your Tailscale account. You can start a copy from Paseo on your phone, then close the app while the computers finish. To move files to or from the phone itself, use a one-time browser link.

## Connect your devices

Run Tailscale and the same version of Transfer on each computer. You need Paseo daemon 0.21.5 or later, a Paseo app version 0.21.4 or later and a daemon runtime with `node:sqlite` support. The plugin calls the Tailscale CLI from its standard Windows installation folder or the daemon's PATH on Linux. Sign in to the same Tailscale account on each device. No separate plugin account or API key is required.

Open **File transfer → Devices** on each computer. Enter the absolute path of an existing folder, choose its permissions and select **Share folder**. The initial list is empty. Start with a dedicated read-only source and a writable inbox on the other computer.

## Copy and verify

In **Files**, choose a different computer in each pane and open the two shared folders. Click files or folders to select them. Click a folder twice, or its arrow, to open it. Then choose **Copy to** followed by the other computer’s name. You can also drag between panes on the web. Folders merge. Duplicate files are **replaced by default**. Choose **Keep both** or **Skip** to change how new transfers handle conflicts.

Each Paseo host remembers your last conflict choice, tab, left and right computers, phone and permission choice for new shares. These preferences also apply when you reopen the plugin on another client connected to that host. File selections, one-time links and per-job relay approval do not carry over to new transfers.

**Transfers** shows progress, speed, errors and SHA-256 verification. The receiver reads the saved data to verify it. You can pause, resume or cancel a job. Cancellation leaves completed files in place. Both daemons must stay running for transfers to progress. Interrupted jobs can resume after restart.

## Ask an agent to copy files

In a foreground Paseo conversation with plugin tools enabled, try “Copy report.pdf from this computer’s shared Reports folder to Downloads on my Windows laptop and check the result.” You can type or dictate the request. Paseo or your keyboard handles speech input. Transfer does not use the microphone.

The agent can find computers, browse shared folders, queue copies and check a batch. Agent copies use the initiating host’s saved conflict choice, including replacement. Agents cannot change these preferences, share folders or unblock devices through these tools. Share the folders in **Devices** first. For batch tracking, use Transfer 0.2.0 or later on the sending computer. Older senders return a count only. Check **Transfers** before requesting another copy.

The agent provider may receive the request, computer names and IDs, shared paths, directory entries, permissions, sizes, timestamps, free space, job details, errors and SHA-256 digests. Tool results exclude file contents and phone links. The tools are unavailable in background sessions and when the provider disables them.

## Phone transfers

Select your iOS or Android device in **Files**. Choose the **Upload from phone** button at the bottom of a writable folder, or select one file and choose **Send to phone**. Open the link on the selected phone with Tailscale connected. The link works once within two minutes for that device and destination or file. A browser session lasts up to 12 hours and ends on plugin restart.

On hosts running Transfer 0.3.0 or later, an upload link uses the conflict choice in effect when you created it. The phone page shows that choice. Create a new link to change it. Keep the page in the foreground. To resume an upload, select the original file in the same browser and destination. Download resumption depends on the browser's support for HTTP range requests. The page uses a session cookie and stores the upload ID, destination, file size and modification time locally until the upload succeeds.

The Paseo screen follows the app language and supports English and Simplified Chinese. The separate phone page, notifications and some service errors are in Chinese.

## Who can access files

Transfer checks the source IP and stable device ID with Tailscale. Automatic access excludes other accounts, tagged nodes, shared-in devices and unrecognized operating systems. Blocking a device applies to this computer and persists after restart.

**Any application on an unblocked computer under your account can request access to the shared files.** Read access includes browsing and copying. Write access also allows creating folders and replacing files. A separate grant on a subfolder takes precedence. Revoking it restores access inherited from any shared parent. Revoking a grant leaves the files on disk.

**Use home folder** fills in the path and keeps the permission shown. The first choice is read only. Review the scope before sharing. The plugin blocks top-level dotfiles and dot folders in your home, NTUSER files, the home-level paseo-transfer folder, its private data and a custom PASEO_HOME. It also excludes AppData and sensitive names such as `.ssh`, `.gnupg`, `.aws`, `.config`, `.git`, `.env` and `.env.*` at any depth. These filters check paths. Secrets saved under other names can still be shared. Recursive copies skip protected entries, symbolic links, hard-linked files and special files. Names must work on Windows. Keeping both copies requires hard-link support at the destination.

## Network and storage

Transfer listens on the computer's Tailscale IPv4 address at TCP port 24821. Allow that traffic between the intended devices. File contents travel over HTTP inside Tailscale's encrypted network. Transfers prefer a direct connection. A sustained relay route pauses the job unless you allow relaying. Some bytes may pass over a relay before the next route check.

The plugin reads Tailscale status and runs connection probes. Paseo receives device names and addresses, directory listings, transfer details and phone links. Job notifications can include file paths and errors. Each daemon stores grants, favorites, blocked devices and job history under `plugin-data/paseo-transfer` in its Paseo data directory. Partial files use the prefix `__paseo_tmp_` in the destination.

For Windows setup, a host can serve a manually staged `Paseo-Windows.zip` to a designated computer for 24 hours from the file's modification time. This endpoint is empty by default. It only serves an archive placed in the plugin's private delivery folder for that device. The recipient chooses whether to download and run it.
