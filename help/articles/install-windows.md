---
id: install-windows
title: Installing deepdive on Windows
summary: Run the same containers inside WSL2, with Docker Desktop, Rancher Desktop or Podman Desktop.
area: install
industries: all
keywords: install, windows, wsl, wsl2, docker desktop, rancher desktop, podman desktop, hyper-v, windows server, memory, wslconfig
public: true
order: 30
---
## How it runs on Windows
deepdive runs on Windows 10/11 and Windows Server 2022/2025 inside **WSL2** (the Windows Subsystem for Linux), with the same containers as on a Linux server. You can also run a Linux virtual machine under Hyper-V and follow [Installing deepdive on a Linux server](help:install-linux) inside it.

## Before you start
1. **Turn on WSL2** and install a Linux distribution (Ubuntu 22.04 or later): in PowerShell as an administrator, `wsl --install`.
2. **Install Docker** for WSL2: Docker Desktop, Rancher Desktop or Podman Desktop. Docker Desktop needs a paid subscription in companies of 250 people or more, or with revenue over 10 million dollars; the other two are free.
3. **Give WSL enough memory.** WSL takes half the machine's memory unless `%USERPROFILE%\.wslconfig` says otherwise. deepdive needs 8 GB at least, 16 GB or more with the optional parts; if WSL runs short it hangs rather than failing cleanly. For example:
   ```
   [wsl2]
   memory=20GB
   ```
   Then `wsl --shutdown` and open your distribution again.
4. **For a GPU** (photogrammetry and faster AI): an NVIDIA driver for Windows with WSL support, and GPU support turned on in your Docker tool.

## Install
Open your Linux distribution's terminal and run the one-line installer there, `curl -fsSL https://get.oceansai.tech | bash` (if that address doesn't answer, `curl -fsSL https://github.com/oceans-ai/deepdive/releases/latest/download/get.sh | bash`); it downloads, checks and installs deepdive in your Linux home folder. Or put deepdive's files inside the Linux file system (for example in your home folder, not on a Windows drive: it is much faster), and run `./deepdive install` as in [Installing deepdive on a Linux server](help:install-linux).

For a trial on the same computer, give `http://localhost` as the address: the app is then at `http://localhost` from Windows too, starting with `http://localhost/setup`. For others to use it, give the computer's name or address with `https://`.

## Good to know
- Editors and their extensions running in WSL use WSL's memory too; leave room for them.
- The file store needs at least 1.5 GB of memory of its own, and a 3D tiling job up to 4 GB.
- Back up with `./deepdive backup` ([Running your installation](help:install-running)), and copy the backup off the computer.
- The installer's doctor (`./deepdive doctor`) notes that a Linux server is better for production.

## Related
- [What you need to install deepdive](help:install-requirements)
- [The first run](help:first-run)
