# HamDesk by VE7TXK

Contest logger and station control in one app, for Windows, Mac and Linux.
Logging, radio, rotor, CW and digital in one window. Everything runs on your
own computer.

I wanted one program for the whole station that's quick to learn, so I built it.

## Install

Get the zip for your system from
[Releases](https://github.com/tristedw/hamdesk/releases) and unzip it somewhere
you can write to, not Program Files.

- **Windows**: run `HamDesk.exe`. It isn't signed, so Windows may warn you.
  More info, then Run anyway.
- **Mac**: run `xattr -cr HamDesk.app && codesign --force --deep -s - HamDesk.app`
  once in Terminal, then open it. `arm64` is Apple chips, `x64` is Intel.
- **Linux**: run `./hamdesk`. If the sandbox complains, run
  `sudo chown root chrome-sandbox && sudo chmod 4755 chrome-sandbox` in that
  folder. Add yourself to `dialout` to use serial ports.

After that it updates itself. It looks for a new release when it starts,
downloads it, and puts it in when you close the app. You can turn that off in
Settings, Updates.

## What it does

- 277 contests with live scoring, dupes, mults, Cabrillo and ADIF
- Radio control for Icom, Yaesu, Kenwood, Elecraft, Ten-Tec, Flex and anything
  Hamlib knows. Full panel for the FT-450D, seek to the next signal
- Rotor panel with map and presets, for my
  [G-450ADC controller](https://github.com/tristedw/rotor-controller) and the
  common commercial boxes
- CW by WinKeyer, radio or serial line, RTTY and PSK, voice messages, WSJT-X link
- Noise canceller for voice and CW, live or on a recording
- Clusters, bandmap, two radios, several computers on one log
- Practice mode with a pretend radio and callers
- Remote station: the radio, rotor and sound of a HamDesk on another computer work like
  your own, over any tunnel or your own free Cloudflare relay (`relay`, `npx wrangler deploy`).
  Needs a code, and stops sending when the link drops
- Settings and paddle keying for my
  [remote CW keyer](https://github.com/tristedw/remote-cw-keyer)
- A side bar that swaps between screens for contesting, the radio, listening, digital
  and the rotor. Each one stays the way you left it
- High contrast, red night colors, color blind safe spots, big buttons, any text size,
  and a voice that reads out dupes, mults and the frequency

`Ctrl Space` finds any setting or command, `Alt 1` to `Alt 9` swap screens. Drop an ADIF, `ham.s3db`, `.udc`,
`.mc` or call history file on the window to import it.

Most of this has only been tested against simulated gear so far. The contest
picker says which contests have only a rough score. Open an issue if your radio
misbehaves.

## Build

Node 22.13 or newer.

```
npm install
npm start          # run it
npm test           # needs socat for the serial tests
npm run package    # zips for every system, in out/
```

To put out a new version, bump `version` in `package.json`, run
`npm run package`, and make a release tagged `v` plus the version with the zips
attached. Keep the file names, the updater looks for them.

Country data is AD1C's Big CTY, license in `data/LICENSE-bigcty.txt`.
