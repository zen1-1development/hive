# Hive

A team of AI agents for Roblox Studio, with a memory they share.

**[Website](https://hivedev.app/)** | **[Download](https://github.com/zen1-1development/hive/releases/latest)** | **[Guide](https://hivedev.app/guide.html)** | **[Privacy](https://hivedev.app/privacy.html)**

## Your data

Hive has no accounts, no tracking and no server of its own. Your agents, notes, chats and keys stay on your PC. When an agent works, Hive sends what it needs to the AI you picked. The [privacy policy](app/public/privacy.md) lists every other request Hive makes, and the code is here to check it.

## Run it from the source

You need Node 24. There is nothing to install and no build step.

```
cd app
node launch.js
```

Run the tests with `npm test` in `app`. They work in a temporary folder and use pretend AIs.

## macOS and Linux

```
sh build/install.sh
```

This puts Hive in `~/Hive` with an icon to start it, and never needs sudo. It uses your Node when that is 24 or newer, and otherwise gets the official one from nodejs.org and checks it. `sh ~/Hive/install.sh --uninstall` removes Hive and keeps your memory.

Your keys are locked with a master key in the keychain of macOS, or in the keyring of Linux (`secret-tool`). Without a keyring Hive does not save keys: they work until it closes. Roblox Studio exists for Windows and macOS only. On Linux everything else in Hive works.

## Make the files for a release

- `build\setup.ps1` makes the setup file for Windows.
- `node build/pack.js` makes `hive-app.tar.gz` for macOS and Linux.
- `node build/speed.js` measures how fast Hive is on your computer.

## What is where

- `app`: the app. A small local server (`server.js`, `lib`) and the pages (`public`).
- `build`: the programs around it, the setup and their tests.
- `brand`: the Hive font.
- The other files are the website.

## License

The code is under the [MIT license](LICENSE). The Hive name, logo and banner are not part of it: please give your own version its own name and logo.

The setup brings Node.js along, under [its own license](build/node-LICENSE.txt).

Hive is not made by or connected to Roblox, Anthropic, OpenAI, Google or xAI.
