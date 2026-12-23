# Building Orbit

You need Windows 10 or 11 (64-bit) and [Node.js](https://nodejs.org) 22 or newer.

```powershell
cd app
npm install
npm start
```

`npm start` runs Orbit from the source. The controller and save-backup helpers are only found when the `bundle` folder below exists; everything else works without it.

## Making the installer

The installer also packs four programs that are not kept in this repository. Put them in a `bundle` folder next to `app`:

| Folder or file | Where to get it |
|---|---|
| `bundle\ludusavi\ludusavi.exe` | https://github.com/mtkennerly/ludusavi/releases (win64) |
| `bundle\ds4windows\` | https://github.com/emucores/DS4WindowsNexus/releases (`DS4Windows-Nexus-x64.zip`, unpacked) |
| `bundle\hidhide\HidHide_1.5.230_x64.exe` | https://github.com/nefarius/HidHide/releases |
| `bundle\downloads\vc_redist.x64.exe` | https://aka.ms/vs/17/release/vc_redist.x64.exe |

Then:

```powershell
cd app
npm run dist
```

The installer appears in `dist`.

## Where things are

| | |
|---|---|
| `app\main.js` | The window, tray, controller and Windows integration |
| `app\server.js` | The local server behind the screens (only reachable from this PC) |
| `app\lib\` | Game scanning, game mode, emulators, saves, music, video |
| `app\public\` | Everything you see |
