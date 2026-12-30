# Relay

Lets a HamDesk at the radio and a HamDesk somewhere else meet, without an open port.
It runs on your own Cloudflare account, the free plan is enough for about a day of listening per day.

    npx wrangler login
    node deploy.mjs

Paste the line it prints in HamDesk at the radio: Settings, Remote station, Radio is here, Relay.
The other computer gets it from the station.

- That line works like a password. Without it the relay lets nobody in
- Sound and commands are encrypted between the two HamDesks, Cloudflare only sees when and how much
- Friends get a code of their own from HamDesk, never give them this line. HamDesk tells the relay who may come in
- To update the relay and keep the line run `node deploy.mjs same` and paste the line you have
- For a new line run `node deploy.mjs <name>` with the name you have, the old line and the codes of your friends stop working
