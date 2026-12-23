# Orbit

A console-style home for your Windows PC. Your PC games, console games, TV apps and music in one full-screen place, with mouse, keyboard or controller.

![A short tour of Orbit: Home, Game mode, Learn and setting up consoles](docs/preview.gif)

[Download the sharper video](docs/preview.mp4?raw=true) (MP4, 3 MB, 19 seconds, no sound)

**This is a beta.** It has been used every day on one PC. Yours may show problems we haven't seen, so please [tell us](#something-not-working).

## What it does

**Finds your games.** Steam, Epic, GOG and other launchers, your own game folders, and any program you add by hand. Covers and descriptions are fetched for you.

**Game mode.** When a game starts, other programs slow down, the PC switches to its fastest power setting, and Orbit itself rests. Everything goes back when you stop. With your permission it also pauses Windows Update, search indexing, SysMain (Windows' app preloading) and OneDrive while you play.

![Game mode](docs/game-mode.jpg)

**Console games.** During setup, Orbit can download a free emulator for each console straight from the people who make it, and set it up for full screen and a controller.

![Setting up consoles](docs/consoles.jpg)

| Console | Emulator |
|---|---|
| PlayStation | [DuckStation](https://www.duckstation.org) |
| PlayStation 2 | [PCSX2](https://pcsx2.net) |
| PlayStation 4 | [shadPS4](https://shadps4.net) |
| PSP | [PPSSPP](https://www.ppsspp.org) |
| GameCube and Wii | [Dolphin](https://dolphin-emu.org) |
| Game Boy, Color and Advance | [mGBA](https://mgba.io) |
| Nintendo DS | [melonDS](https://melonds.kuribo64.net) |
| Nintendo 3DS | [Azahar](https://azahar-emu.org) |
| Nintendo Switch | [Ryujinx](https://ryujinx.app) |

> **Orbit does not include or download games, BIOS files, firmware or keys.** Some consoles need them. Use files from consoles and games you own. Please don't ask for them here.

**TV apps and music.** YouTube, Netflix, Crunchyroll, Apple Music and more open full screen. You sign in with your own account.

**Learn.** Short interactive lessons in trading, engineering and science. The trading lessons use practice money only and are not financial advice.

![Learn](docs/learn.jpg)

## Install

1. Download `Orbit-Setup-0.9.0.exe` from [Releases](../../releases).
2. Open it. Windows may say **"Windows protected your PC"**, because this free project has no paid signing certificate. Choose **More info**, then **Run anyway**, only if you downloaded it from this page. The release notes list the file's SHA-256 checksum so you can check it.
3. Orbit walks you through setup. Every step can be skipped and changed later in Settings.

You need 64-bit Windows 10 or 11 and an internet connection for covers and downloads. Downloading all nine emulators takes about 290 MB. On older versions of Windows 10, Orbit may not be able to unpack PCSX2, Dolphin and mGBA; use their Website buttons instead.

### Removing it

1. If you gave Game mode permission to pause Windows Update, first open **Pause Windows jobs while playing** in Orbit's Settings and choose **Remove it**. It is a small Windows task (`Orbit game helper`) that uninstalling Orbit does not remove.
2. Uninstall Orbit in Windows Settings › Apps.
3. Your library, downloaded emulators and their saves stay in `%APPDATA%\Orbit`. Delete that folder only if you no longer want them.

## Controls

| | Keyboard | PlayStation controller | Xbox controller |
|---|---|---|---|
| Move | Arrow keys | D-pad or left stick | D-pad or left stick |
| Open | Enter | Cross | A |
| Back | Esc | Circle | B |
| Quick menu | Tab | PS button | View + Menu, in a game |
| Search | Just type | | |
| Minimise a game | | Hold the PS button for 1 second | |
| Force close a TV app | | PS + Circle | |

The mouse works everywhere.

## Your privacy

- There is no Orbit account, and Orbit has no tracking or adverts of its own. Your library, settings and play history stay on your PC.
- To show covers, descriptions, prices, lyrics and charts, Orbit sends things like game and song titles to public services such as Steam, Epic, GOG, Wikipedia, SteamGridDB, HowLongToBeat, LRCLIB, Apple, Yahoo Finance and YouTube.
- TV and music apps are the services' own websites, and their privacy rules apply there.

## Known limits

- Tested mainly on one Windows 11 laptop with a PlayStation 5 controller. Xbox controllers and Windows 10 have had much less testing.
- Orbit does not update itself yet. New versions appear on the Releases page.
- English only.
- Netflix and similar apps decide their own picture quality on a PC.

## Something not working?

Open an [issue](../../issues) and say what you did, what happened, and your Windows version. `server.log` in Orbit's library folder (`%APPDATA%\Orbit\Library\data`) often shows why. It can contain game names and folder names from your PC, so read it before you share it.

## Building it yourself

See [BUILDING.md](BUILDING.md).

## Licence and credits

Orbit's own code is under the [MIT licence](LICENSE). It stands on a lot of other people's work: see [THIRD-PARTY.md](THIRD-PARTY.md).

Orbit is not connected to Sony, Nintendo, Microsoft, Valve, Epic, Netflix, Google or any other company whose name or logo appears in it. The pictures on this page show free, open-source games.
