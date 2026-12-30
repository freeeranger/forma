<p align="center"><img src="packages/desktop/build/icons/128x128.png" width="80" alt=""></p>

<h1 align="center">Forma</h1>

<p align="center">A cross-platform design tool that works in real HTML and CSS, with AI built in from the start.</p>

![The Forma editor](docs/images/hero.jpg)

## Everything you'd expect from a design tool

Frames and auto layout, components with variants, variables, a pen for vectors, and prototypes you can click through.

![Layers, a selected card, and its auto layout settings](docs/images/editor.jpg)

## Real HTML and CSS

Auto layout is flexbox, and colors and spacing are CSS variables. What you design is what gets built.

![A selected card and its CSS](docs/images/code.jpg)

## Bring your own AI

Ask for a change in the chat and watch it happen on the canvas. It runs on your Claude plan through Claude Code, an API key, or a model on your own machine. Claude Code, Codex and Cursor can connect too.

![The AI chat next to a phone layout it made](docs/images/ai.jpg)

## Keep going on your phone

Look around a design, ask the AI, leave comments, and change colors, sizes and text. Your phone connects to Forma on a computer you leave running, in the browser or with the Android app.

![Three phone screens: changing a card's color and corners, the AI chat, and a comment on a button](docs/images/phone.jpg)

## Your files, on your computer

A design is a folder of plain files. No account, nothing in the cloud, and it works with git.

![A design folder: forma.json, tokens.css, and a page file for each frame](docs/images/files.jpg)

## Download

Forma is free and open source. Get it for Linux, macOS and Windows from [Releases](https://github.com/freeeranger/forma/releases/latest), and for your phone as an [Android app](docs/hosting.md#the-android-app). You can also [host it](docs/hosting.md) and use it in the browser.

On Linux, take the `.deb` if your system uses those. The `.AppImage` needs FUSE 2 and has to be made executable first.

The app isn't signed, so macOS and Windows stop it the first time you open it. On macOS, go to System Settings › Privacy & Security and click Open Anyway. On Windows, click More info, then Run anyway.

The app keeps itself up to date. In Settings › Updates you can switch to Canary, always the latest build of `main`, or have it ask before it installs anything.

## Docs

- [Using Forma](docs/guide.md)
- [All features](docs/features.md)
- [Connecting agents](docs/agents.md)
- [Hosting](docs/hosting.md), for your own devices or for a team
- [Plugins](docs/plugins.md)
- [Building from source](docs/development.md)

Forma is licensed under [Apache 2.0](LICENSE).
