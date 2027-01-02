# HamDesk by VE7TXK

Contest logger and station control in one app, for Windows, Mac and Linux.
Logging, radio, rotor, CW and digital in one window. Everything runs on your
own computer.

I wanted one program for the whole station that's quick to learn, so I built it.

## What it does

- 277 contests with live scoring, dupes, mults, Cabrillo and ADIF
- Radio control for Icom, Yaesu, Kenwood, Elecraft, Ten-Tec, Flex and anything
  Hamlib knows. Full panel for the FT-450D, seek to the next signal
- Waterfall of the whole band from an SDR next to your radio: SDRplay, RTL-SDR,
  Airspy HF+, HackRF and more. Works over the remote station too
- Rotor panel with map and presets, for my
  [G-450ADC controller](https://github.com/tristedw/rotor-controller) and the
  common commercial boxes
- Live APRS map around the station, also when it's far away: positions, tracks, weather
  and telemetry. It only listens
- CW by WinKeyer, radio or serial line, RTTY and PSK, voice messages, WSJT-X link
- Noise canceller for voice and CW, live or on a recording
- Name, town and country of a call as you type it, with a link to its QRZ page
- Clusters, bandmap, two radios, several computers on one log
- Practice mode with a pretend radio and callers
- Remote station: the radio, rotor and sound of a HamDesk on another computer work like
  your own, over [your own free relay](#set-up-a-relay).
  Needs a code, and stops sending when the link drops
- Settings and paddle keying for my
  [remote CW keyer](https://github.com/tristedw/remote-cw-keyer)
- A side bar that swaps between screens for contesting, the radio, listening, digital
  and the rotor. Each one stays the way you left it. Open the panels you like and press
  **Save screen** to keep them as your own screen, right click it to change or delete it
- High contrast, red night colors, color blind safe spots, big buttons, any text size,
  and a voice that reads out dupes, mults and the frequency

`Ctrl Space` finds any setting or command, `Alt 1` to `Alt 9` swap screens. Drop an ADIF, `ham.s3db`, `.udc`,
`.mc` or call history file on the window to import it.

## Install

Get the zip for your system from
[Releases](https://github.com/tristedw/hamdesk/releases) and unzip it somewhere
you can write to. Your own folder is fine, Program Files is not.

| Zip | For |
| --- | --- |
| `windows-x64` | Windows 10 and 11 |
| `mac-arm64` | Mac with an Apple chip |
| `mac-x64` | Mac with an Intel chip |
| `linux-x64` | Linux on a normal PC |
| `linux-arm64` | Linux on ARM, like a 64 bit Raspberry Pi |

The app isn't signed, so each system makes you say yes once.

**Windows**: run `HamDesk.exe`. If a blue box says Windows protected your PC, press
More info, then Run anyway.

**Mac**: put `HamDesk.app` in Applications, open Terminal and run

```
cd /Applications
xattr -cr HamDesk.app
codesign --force --deep -s - HamDesk.app
```

Then open it. Skip this and macOS may say the app is damaged. Say yes when it asks for
the microphone, that's how it hears the radio.

**Linux**: run `./hamdesk`. If it complains about the sandbox, run this in its folder:

```
sudo chown root chrome-sandbox
sudo chmod 4755 chrome-sandbox
```

For serial ports run `sudo usermod -aG dialout $USER`, then log out and back in. On
Arch the group is `uucp`.

## Set it up

Four steps come up on the first start: your call, your radio, CW and how it looks. You
can skip the radio and CW and do them later in Settings. `Ctrl Space` finds any setting
by name.

No radio at hand? Pick **Practice radio (no hardware)** as the model. It acts like a real
one, and can send you callers.

- [Your call](#your-call)
- [Radio](#radio)
- [SDR waterfall](#sdr-waterfall)
- [Sound](#sound)
- [CW](#cw)
- [Push to talk](#push-to-talk)
- [Rotor](#rotor)
- [APRS map](#aprs-map)
- [Noise cancelling](#noise-cancelling)
- [RTTY, PSK and WSJT-X](#rtty-psk-and-wsjt-x)
- [Start a log](#start-a-log)

### Your call

Settings, Call and address. Type your call and the zones fill themselves in. Add your
**Grid** too, the map, headings and distances start from there.

### Radio

1. Connect the radio to the computer, by its own USB port or a CAT interface. On
   Windows, install the driver from the maker first if no new COM port shows up.
2. Close every other program that uses that port. Only one can have it.
3. Settings, Radio. Pick the **Model**, then the **Port**.
4. Set **Speed** to the same number as in the radio's own menu.
5. The light turns green and shows your frequency.

**Find my radio** tries every port and speed for you. It works with Yaesu, Kenwood and
Elecraft radios that use text commands.

Some interfaces show two ports. On a Yaesu SCU-17 the Enhanced one is for CAT and the
Standard one is for CW and PTT.

- **Icom**: the **CI-V address** has to match the radio. Each model starts with its
  factory one.
- **Flex and SunSDR**: they go over the network, so put in an address in place of a port.
- **Not in the list**: start Hamlib's `rigctld` and pick **Any other radio through Hamlib
  rigctld**.

If it stays red, check the speed and that the radio is on, then press **Reconnect**.

### SDR waterfall

An SDR next to the radio can draw the band for you. In the Spectrum panel, pick **SDR** as
the source. HamDesk finds the SDR by itself, or says what is missing.

| SDR | Needs |
| --- | --- |
| SDRplay | the [SDRplay API](https://www.sdrplay.com/api/), version 3. SDRuno installs it too |
| RTL-SDR, Airspy HF+, HackRF | its library. If HamDesk can't find it, put the folder of any program that has it in **Folder with its library** |
| LimeSDR, BladeRF, Pluto, USRP and others | SoapySDR with the plugin for it |
| On another computer | rtl_tcp or SpyServer there |
| SDRplay that has to stay in SDRconnect | the WebSocket turned on in SDRconnect |

Only one program can have an SDR, so close SDRuno and the like first. HamDesk lets go of
it again when the Spectrum panel is closed.

Click a signal to tune there. The span can be the whole band or as narrow as 10 kHz. The rest is
in Settings, Radio, SDR: which one, antenna input, a converter.

Weak signals should show without touching anything. If they don't, move **Brightness** to
the right first. **Adjust** opens the rest: **Sharpness** (finer brings out weak CW),
**Averaging**, **Speed**, **Range**, **Colors**, **Hold peaks** and **Level the noise**.
**Back to auto** undoes it all. Ctrl and the mouse wheel change the span.

The gain steps and filters of your SDR are in Settings, Radio, SDR under **Gain and
filters**. It lists what your SDR has while it runs, and what the gain is now. If the
panel says the signal is too strong, raise **Front end step**.

An SDR can also hang on an IF tap or IF output of the radio. It then stays on one frequency and the radio
does the tuning. Press **Find out how it is connected**, best on a busy band: HamDesk
moves the dial by 3 kHz and back and sees which IF it is. Or pick it yourself under
**IF of**. If signals sit a little off, tune one in, right click it in the panel and pick
**I hear this one**. That is remembered for each mode.

**Don't connect an SDR to the antenna you transmit on** without a switch or splitter made
for that. Your own power breaks it.

### Sound

The radio's sound has to reach the computer, and yours has to get back to the radio. Most
newer radios and interfaces do both over USB and show up as a sound card, often called
USB Audio CODEC. With an older radio, run a cable from its audio out to the computer's line
or mic input.

In Settings, Sound:

| Tab | Set | To |
| --- | --- | --- |
| Voice messages | **Play to the radio** | the radio's sound card |
| Voice messages | **Record from** | your mic |
| Digital modes | **Receive from** and **Send to** | the radio's sound card |
| CW reader | **Listen to** | the radio's sound card |
| Headphone alerts | **Play to** | your headphones |

Make sure Windows itself doesn't use the radio as its default output, or every ding goes
to the radio.

If nothing comes in, let apps use the microphone. That's in the privacy settings on
Windows and Mac.

### CW

Settings, CW, **Keyer**. Pick what keys your radio:

- **WinKeyer**: pick its port.
- **The radio sends it by command**: nothing more to set, but not every radio can.
- **A serial port line keys the radio**: pick the port, then the line for **Key on** and
  the one for **PTT on**. On an SCU-17 that's the Standard port, DTR for the key and RTS
  for PTT. The radio's own menu has to agree.

Try it on a dummy load first. If the first dit gets cut off, raise **PTT lead, ms**.

`F1` to `F12` send your messages. Change them under Settings, CW, Messages.

### Push to talk

Settings, Radio, Push to talk. **By radio command** works for most radios, else pick the
line your interface uses.

**Hold to talk** next to the frequency sends while you hold it. You can give it a key with
**Talk key**, and it always stops by itself after the time you set.

If the radio goes into transmit but no power comes out when HamDesk plays your voice, tick
**Send voice through the data jack**. The radio's data mode then has to be set for
sideband. On the FT-450D that's menu 26, user USB.

### Rotor

1. Settings, Rotors and antennas, **Add a rotor**.
2. Pick the **Controller**, then its port, or the address if it's on the network.
3. The light turns green and shows the heading.
4. Open the Rotor screen in the side bar. Click on the map to turn there, shift click for
   the long path.

If the heading is off by the same amount everywhere, put that in **Antenna offset,
degrees**. For my [G-450ADC controller](https://github.com/tristedw/rotor-controller) pick
the USB one, or the one through rotor-server if you keep that running. Anything Hamlib knows
works through `rotctld`.

Watch the antenna on the first few turns. **Practice rotor, no hardware** is there to try
the screen.

### APRS map

1. Open the Map panel, **APRS**, and press **Turn on the APRS map**. Your call has to be set.
2. Click a station for its speed, weather or telemetry. **Follow** keeps it on the map
   wherever it goes.
3. Click the round mark in the middle for your own station: frequency, antenna heading and, on
   a remote one, the link.

The middle is the grid square of the station. For something closer, or if your station has its
own tracker or weather station, open Settings, APRS map, Station beacon. Put the tracker's call
in **Its APRS call** and its position and telemetry count as the station's. Or type the
**Place of the station**, that stays on your computer.

HamDesk only listens, it never sends your position. The APRS server does list your call and your
area, rounded to about 10 km, on a page that anyone can read. The street map comes from
OpenStreetMap, which sees the part you look at. Turn off **Street map behind the stations** to
stop that.

### Noise cancelling

1. Settings, Sound, Noise cancelling. **Radio sound comes in on** is the radio's sound
   card, **Play it on** is your speakers or headphones. Never the radio.
2. Open the Listen screen and press **Listen** in the Noise canceller panel.
3. **Clean** switches between the cleaned sound and the plain one.
4. Turn the radio's own sound down, or you hear both.

It picks voice or CW by the mode of the radio. A very old computer may be too slow for it,
it says so and plays the plain sound.

### RTTY, PSK and WSJT-X

RTTY and PSK are built in and use the sound cards from the Digital modes tab. fldigi, MMTTY
and 2Tone work too, pick them in Settings, Digital.

For WSJT-X, in Settings, Digital, WSJT-X and JTDX:

1. Tick **Take contacts and decodes from WSJT-X** and
   **Let WSJT-X share the radio through HamDesk**.
2. In WSJT-X pick the radio Hamlib NET rigctl with the address HamDesk shows there.
3. In WSJT-X, Settings, Reporting, use UDP server `127.0.0.1` and port `2237`.

### Start a log

Press **Start a log**, find your contest and check what you send. For everyday contacts pick
**Everyday log**. Type a call, `Space` moves on, `Enter` logs it.

### Names from QRZ

Under the call box you see who you are talking to. Calls from the US, Canada and Germany
work right away, through [HamDB](https://hamdb.org). For the rest of the world open
**Settings, Call lookup** and sign in to [QRZ](https://www.qrz.com) with your call and password, or to
[HamQTH](https://www.hamqth.com), which is free. A free QRZ account gives name, town and country for
about 100 calls a day, a paid one adds the grid and has no limit.

Typed calls go to those sites. Turn off **Show name, town and country when I type a call** to stop that.
Logins stay on your computer. Windows locks them with your account, on Mac and Linux they sit in
a plain file that only your user can read.

### Band conditions

The **Band conditions** panel says go, maybe or no go for each band, with the next 24 hours next
to it. Tall green is go, half height is maybe. Pick where you want to get to, or click a band to
see every part of the world. It sits next to Rate and Score on the Contest screen, and under
**Panels** in the side bar.

It works that out on your computer from your grid, your power and the solar flux, K and X-ray
numbers from [NOAA](https://www.swpc.noaa.gov). NOAA is only asked while the panel is open and is
not told who or where you are. Voice and CW spots from people in your CQ zone count for more than
the numbers, so connect a cluster. It is a forecast for a dipole, not a promise. 6 m openings
mostly show up through spots.

## Use your radio from somewhere else

You need HamDesk on both computers, the one at the radio and the one you sit at. Get the
radio, sound and rotor going on the radio computer first.

1. Set up a relay, see below. You do that once.
2. At the radio: Settings, Remote station, **Radio is here**. Tick **Let another computer
   use this radio**, and **It may transmit** if you want to send. Paste the relay's line in
   **Relay**, then press **Copy the code**.
3. On the other one: Settings, Remote station, **Radio is somewhere else**. Paste the
   code and press **Connect to the station**.
4. Still there, pick your **Microphone**. Noise cancelling plays on this computer too.

From then on both computers find each other when HamDesk is open on them. There are no
ports to open and nothing to change on your router.

Have HamDesk start with the radio computer, so it's there after a reboot. On Windows, put a
shortcut to `HamDesk.exe` in the folder that `shell:startup` opens.

### Let friends use your radio

1. Settings, Remote station, **Who can use it**. It works at the radio and on your other
   computer while that is connected.
2. Type a name or call, press **Add a friend**, then **Copy their code** and send it to them.
3. They install HamDesk, open Settings, Remote station, **Radio is somewhere else**, paste
   the code and press **Connect to the station**. There is no relay to fill in.

A new friend can listen and tune. Pick **Transmit too** only for people who are licensed for
it, it is your station and you answer for it. They get the whole radio, menus, memories and
the SDR's settings too, and what they change stays that way. The SDR's address and library
folder, your codes, the relay and who can use it stay with you. Only VOX goes off when they leave.
**Off** cuts one person off at once, the others keep their codes.

One person has control, the others listen in: they hear what the radio hears and see the dial,
the meters and the waterfall, also while someone else sends. Only the one sending has the radio
turned off. They see who it is. A bar at the top of
the window says who is there:

- **Ask for control** asks the one operating, who can press **Hand over** or **Not now**. If they
  do nothing for a minute, you get it (not when the setting below is on Never)
- **Take control** is for you, and for anyone when nobody is operating
- **Just listen in** gives control away and stays connected

Someone who does nothing for 10 minutes gives way when others are there. Change that under
**Control goes free after doing nothing for**. Up to six friends fit at the same time.
Never give anyone your own station code.

If the page says your relay is too old for friends or for listening in, download the source code again, run
`node deploy.mjs same` in its `relay` folder and paste your relay line. The line and
your friends' codes stay the same.

### Use it from your phone

Tune, listen, send CW and turn the rotor from an iPhone or Android phone. It is a web page on
your own relay, so there is no app to install.

1. Settings, Remote station, **On a phone**, at the radio or on a computer that is connected
   to it. Type a name and press **Add a phone**.
2. Point the phone's camera at the QR code and open the link.
3. In the browser menu pick Add to Home Screen. It opens like an app from then on.

The CW page starts in practice, you only hear your own tone. **Go on air** makes the paddles
and messages key the radio. It goes back to practice when you leave the page or the link drops,
and **Stop sending** stops everything. The radio only sends if **It may transmit** is
ticked at the station.

Each phone has its own code. If you lose one, press **Remove** next to it and it is out at once.
You can't talk from the phone, only send CW. Friends can use the page too: they open your relay's
address with `/phone` at the end and paste the code you gave them.

If HamDesk says your relay doesn't have the phone page yet, update it like above.

### Set up a relay

The relay is a tiny program on your own Cloudflare account. The free plan is enough,
that's around a day of listening per day.

1. Make a free account at [cloudflare.com](https://dash.cloudflare.com/sign-up). Open
   **Workers & Pages** there once, so it gives you a `workers.dev` name.
2. Install [Node](https://nodejs.org), then download this repo (Code, Download ZIP)
   and unzip it. Any computer will do.
3. Open a terminal in its `relay` folder and run

   ```
   npx wrangler login
   node deploy.mjs
   ```

   The first one opens your browser to sign in. The second one prints a line like
   `hamdesk-1a2b3c4d5e6f7a8b.yourname.workers.dev/Xk3...`
4. At the radio, paste the whole line in Settings, Remote station, Radio is here,
   **Relay**. It says Connected after a few seconds.
5. Copy the station code and paste it on the other computer.

Treat the line and the station code like passwords. Sound and commands are encrypted
between your two computers, so Cloudflare can't listen in or use your radio. If the line
got out, run `node deploy.mjs hamdesk-1a2b3c4d5e6f7a8b` with your own name to get a new
one, press **Make a new code** at the radio, and paste both again. Friends need their code
sent again then.

If the free requests run out for the day, HamDesk says so and connects again when they
come back at midnight UTC. A relay adds a bit of delay, about a tenth of a second here.

## Use a paddle from somewhere else

My [remote CW keyer](https://github.com/tristedw/remote-cw-keyer) is a small Arduino you plug
your paddle into. Its page shows how to build and flash it.

1. Plug it into the computer you sit at.
2. Settings, Remote CW keyer, tick **Use my remote CW keyer**. HamDesk finds the port by itself,
   now and each time you plug it in.
3. Set the paddle to **Practice, nothing goes out** and send something to try the sidetone.
4. Set it to **Keys the radio** when you are ready.

While you send, the radio's sound goes quiet and you only hear your sidetone, since your own
CW comes back late over the link. Change that under **While I send**.

Speed, sidetone, paddle and typing settings are all on that page, and every firmware version
works. You don't need the bridge or its web page any more. If it still runs, HamDesk says so
and can turn it off, because both would read the same port.

It works with a remote station, or with a radio right there that is keyed by a serial port
line. If your CW breaks up on the way, raise **Paddle delay** on the same page.

No paddle with you? On the **Arrow keys** tab, tick **Use the left and right arrow keys as a
paddle**. Left sends dits, right sends dahs, hold both and they alternate. It starts in
practice. Set it to **Key the radio** when you are ready. While it is on the arrow keys don't
move the cursor in the log entry, use Home and End there.

## Updates

HamDesk looks for a new version when it starts and every half hour, downloads it, and restarts
for it by itself when nobody uses it. A message shows for a minute first, press **Not now** to
put it off for four hours. It waits while the radio sends, the rotor turns, someone used the station
in the last half hour, or you are logging. Everything opens again as it was.

If a new version does not start on your computer, the one from before comes back by itself.

To update right away, press **Check for updates** at the bottom of Settings, then
**Restart to update**. You can turn both off in Settings, Updates: **Get and install new versions
by itself** and **Restart by itself when nobody uses it**.

Your logs and settings are kept, and it makes a backup first. macOS may ask for the
microphone again after an update.

Using a remote station? Both computers do this on their own.

## What has been tried for real

| Tried on real gear | Only on pretend gear so far |
| --- | --- |
| Yaesu FT-450D on Windows, tuning and controls | Every other radio |
| CW through a serial port line | WinKeyer and CW by radio command |
| My G-450ADC controller, through rotor-server | Every other rotor box, and mine straight over USB |
| Listening, tuning and CW messages over the relay | The paddle keyer over the relay |
| Updates on Windows and Mac | Voice over the relay, no power out yet |
| | Every SDR |
| | The arrow keys as a paddle |
| | The phone page |

The contest picker says which contests have only a rough score. Open an issue if your
radio misbehaves, with the model and what the light in Settings says.

## Build

Node 22.13 or newer.

```
npm install
npm start          # run it
npm test           # needs socat for the serial tests
npm run package    # zips for every system, in out/
```

`npm run phone` builds the phone page into `relay/site`, and `npm run build` does it too. Commit
that folder, the relay is put up from it as it is.

`native/sdr` has the small programs that talk to an SDR, made from `native/sdr.c`. After a
change there run `native/build.sh`, it needs `pip install ziglang`.

To put out a new version, bump `version` in `package.json`, run
`npm run package`, and make a release tagged `v` plus the version with the zips
attached. Keep the file names, the updater looks for them.

Country data is AD1C's Big CTY, license in `data/LICENSE-bigcty.txt`.

The noise cancelling models in `data/noise` are not open source. You may run them as part of
HamDesk, all other rights are reserved, see `data/noise/LICENSE-models.txt`.
