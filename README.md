# Jackpot

The card game Jackpot, played with the shapes from a Whot pack, for people in the same room. One shared screen is the table. Every phone is a hand of cards.

**Play it: https://jackpot-whot.pages.dev**

![The host screen while players join](docs/lobby.png)

| The table during a game | A player's phone |
| --- | --- |
| ![Host screen with players seated round the table](docs/table.png) | <img src="docs/phone.png" alt="A phone showing a hand of five cards" width="260"> |

## Start a game

1. On a laptop or TV everyone can see, open https://jackpot-whot.pages.dev/host. It shows a QR code and a five-character game code.
2. Each player scans the QR code with their phone, or opens https://jackpot-whot.pages.dev and types the code.
3. Players enter a name and pick a team. Partners pick the same team.
4. The host chooses the number of teams (2 to 8), the winning score (3, 5 or 7) and the suspects per team, then presses **Start game**. Start stays locked until every team is a complete pair.

Short of players? The host can add a computer team from the lobby.

## How the game is played

You play in teams of two, 4 to 16 players. Partners sit opposite each other. Before you start, agree a secret sign with your partner: a cough, a scratch of the nose, a word.

**The aim** is to collect four cards of the same shape and get your partner to call Jackpot, without the other teams catching your sign.

1. Everyone holds four cards. One player holds five.
2. The player with five cards picks one and passes it to the next seat. That player now holds five and does the same, so the card travels round the table.
3. Keep the shapes you are collecting. Pass on the ones you do not want.
4. When you hold four of a kind, give your partner the sign. Your partner presses **JACKPOT**, and your team wins a point.
5. The first team to reach the target wins. Points are the letters of J-A-C-K-P-O-T.

## The rules this version plays

House rules for Jackpot differ from table to table. These are the ones built in.

**Cards**

- There is one shape for each player, with five cards of each shape. A table of four plays with four shapes; a table of sixteen plays with sixteen.
- Cards not dealt are set aside and come back into play through the swaps below.
- A card passed straight on by two players in a row is one nobody wants. It is set aside and the next player gets a fresh card instead.
- At tables of eight or more, several cards move at once (one for every four players), so nobody waits long.

**Jackpot**

- Only your partner can call Jackpot for your hand. You cannot call it for yourself. If both partners hold four of a kind, either may call.
- A correct call wins your team one letter.
- A wrong call costs your team one letter. A team with no letters loses one suspect instead.
- After a Jackpot, three of the four matching cards are swapped for set-aside cards. No other hand changes, and the card being passed stays with whoever had it.

**Suspect**

- Each team starts with a number of suspects (three unless the host changes it).
- If you think an opponent holds four of a kind, call **Suspect** on them.
- If they can show three cards of three different shapes, you were wrong. Only you see those cards, and your team uses up one suspect.
- If they cannot, you caught them. Two of their matching cards are swapped away and your team keeps its suspect.
- After any Suspect call, that team must wait until two more cards have been passed before calling again.

**Keeping the table moving**

- A phone that sleeps or drops off gets its seat and cards back when the page is opened again. Mid-game, a player can also rejoin by typing the same name.
- If a player has walked away on their turn, the host can pass a card for them.
- The host can deal new hands if the table is stuck, or end the game and go back to the lobby.

The same rules are on the site at https://jackpot-whot.pages.dev/rules.

## Run it on your own computer

You need [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npm start
```

Open the host address it prints (http://localhost:3210/host). Phones on the same Wi-Fi join with the QR code. In this mode there is one game and no game code, and only the computer running it can be the host.

## Checks

| Command | What it checks |
| --- | --- |
| `npm test` | The rules, with thousands of random games at 4 to 16 players |
| `npm run qa` | A full game in real browsers: joining, passing, Jackpot, Suspect, dropped phones |
| `node qa/big-table.js` | A sixteen-player table |
| `node qa/online.js https://jackpot-whot.pages.dev` | The live site: game codes, host protection, play, reloads |

The browser checks use Playwright's Chromium (`npx playwright install chromium`).

## How it is built

- `game.js` holds the rules and nothing else. It has no network code and checks its own card counts after every move.
- `room.js` is one game and the screens connected to it. It decides what each screen may see: your hand goes only to your phone, and cards shown after a Suspect go only to the caller.
- `server.js` runs a room on a laptop.
- `online.js` and `worker.js` run rooms on Cloudflare. Each game code is its own Durable Object, which holds the game and the WebSocket connections. A room nobody has used for a day is cleared.
- `functions/` connects the Cloudflare Pages site to those rooms.
- `public/` holds the pages. There is no framework and no build step beyond copying files.

## Put your own copy online

You need a Cloudflare account. Change the two names in `wrangler.toml` and `wrangler.rooms.jsonc` if they are taken, and the site address in `package.json`.

```
npx wrangler login
npx wrangler pages project create jackpot-whot --production-branch main
npm run deploy
```

`npm run deploy` publishes the rooms first, then the site. `npm run online` runs the online version on your own computer at http://localhost:8799.

To restrict who can start new games online, set a host passcode secret on the rooms Worker (players joining by QR or code never need it):

```
npx wrangler secret put HOST_PASSCODE -c wrangler.rooms.jsonc
```
