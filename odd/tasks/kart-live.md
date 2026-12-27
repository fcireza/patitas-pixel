# Dream Karts live: two people, two devices, one race

An invitation by link opens a room; both race at the same time with Coco and another pet. Only Kart Racer for now.

## Specs

- **S1 Request.** Verbatim (L1, L3): "Es viable que jueguen más de uno a los juegos propios? Ejemplo el de karts?" / "En vivo".
- **S2 Inviting.** "Jugar con alguien" next to race, cup and time trial; the host chooses pet, car, track and level; "Invitar" opens the share menu of the
  phone, or copies the link; a room waits. The link works while the host has the game open; after that it says that the race is over.
- **S3 Joining.** The link lands in the room. The guest sees the track, chooses pet (the taken one shows as taken) and car, and says "ready".
- **S4 The key of the gift** (L4: "A"). Who has not typed the key types it and then lands in the race.
- **S5 The race.** Both start together; no pause; it ends for both when only one is left on the track; rematch without another link, or leave.
- **S6 Broken links.** Who leaves or loses the connection goes on as a kart of the computer, and the other one finishes. The room survives going to the
  messages app to send the link. When two networks cannot be joined, the game says so.
- **S7 The other games** show nothing new.
- **S8 As many people as karts** (L12): the same link lets in up to 3 people, 4 with the host, the karts of a race. Where S2-S6 say "the other person", it is each of them. The computer
  drives the karts without a person. No two people have the same pet. A fifth one is told that the race is full.

## Design

- **D1 Who runs the race.** The host runs the rules for the four karts. It sends snapshots 20 times a second and takes the wheel of the guest. The guest runs the same rules ahead
  of the snapshots with its own wheel (prediction), so its kart answers at once, and eases into the corrections.
- **D2 The state.** `state.friend` is `null` or `{ racerId, vehicleId }`; with it (mode `race` only) `startRace` makes the karts `player`, `friend`, `rival1` (Coco) and
  `rival2` (another pet, neither of the two). `step(state, input, dt, friendInput)` drives the kart `friend` as a person (road help and guide like the player). The rivals measure
  themselves against the mean progress of the two people. The race ends when both people are in, or when only one kart is left. A race with a friend keeps no best time or record.
  `dropFriend(state)` hands the kart `friend` to the computer: from there the race is a usual one.
  Everything on screen reads `karts[0]` with id `player` and `player: true` as "me", so the guest sees the race turned round: `viewOfFriend(state)` puts its kart first with the id
  `player`, and the host's becomes `friend`, also in `owner` and `target` of the shells and bananas.
- **D3 `src/game/kart-racer/live.js`** (pure, no DOM): `viewOfFriend(state)`; `pack(state, ack)` -> a small plain object, about 500-700 bytes of JSON, already turned round for the
  guest; `unpack(base, message)` -> the state, or null when anything in it is not what it should be; `cleanInput(raw)` -> a safe `{ steer, throttle, brake, drift }`;
  `cleanChoice(raw)` -> `{ racerId, vehicleId }` or null (only pets that can be chosen, only known cars); `createFollower(state)` -> the guest's side:
  `frame(input, dt)` predicts and returns the state to draw, `outgoing()` -> the input message (`{ seq, uses, steer, throttle, brake, drift }`, `uses` counts the presses of the item
  button so that a lost message loses none), `receive(message)` corrects and replays what the host has not seen yet, `alone()` -> the last state with the friend dropped, for when
  the host leaves. `createLeader()` -> the host's side of the wheel: `receive(raw)` ignores old and broken messages, `take()` -> `{ input, ack }` once a frame, with `item: true`
  once per press.
- **D4 `src/game/kart-racer/room.js`** (no DOM; the PeerJS class, the clock and the timers are injected): the connection. A reliable channel for the room, and one unordered
  without retries for the race.
- **D5 `src/game/kart-racer/room-card.js`**: the card of the room, HTML over the canvas like the pause card, with the button that shares the link.
- **D6 The game** (`main.js`): a button "Invitar" at the top left of the select screen, always there (L8). The room stays open while the host changes pet, car, track or level.
- **D7 More than two** (S8; replaces "the guest" and "the friend" in D2-D5). `state.friends` is a list of 0 to 3 choices; the karts are `player`, `friend1`..`friend3`, then rivals up to four
  (Coco first). Every guest talks only to the host, on its own connection; the host keeps a wheel per guest and sends each one the race seen from its kart, with everybody's wheel. The race ends when all the people
  are in, or when one kart is left. A guest who leaves becomes a kart of the computer for everybody and the rest go on together; without the host, each guest goes on
  alone. The card lists everybody with who is ready; the host can start with at least one guest in and all of them ready.

## Tasks

- [x] T1 (S4) The gift goes on to the page that was asked for. Route: inline. Commit 8aedd50
- [ ] T2 (S6) Measure a real connection between two homes. No longer blocks T4-T6 (L8). Blocked: the owner's two phones, and leave to publish
- [ ] T3 (S6) A relay for the networks that cannot be joined. Blocked: T2, and an account of the owner (Cloudflare or another)
- [x] T4 (S5, S6; D1-D3) Two people in the rules, snapshots and prediction: `logic.js`, `live.js`. Route: worker. Commit 8a54ef7
- [x] T5 (S2, S3, S6; D4, D5) Room, link and card: `room.js`, `room-card.js`, their strings and style. Route: worker, beside T4
- [x] T6 (S2, S3, S5-S7; D6) The game joins them: invite button, taken pet, start, results, rematch, leaving; README. Route: inline
- [x] T7 Two browsers through the Tailscale address. Route: inline. Two phones: with T2
- [x] T8 (S8; D7) Up to four people: rules, snapshots, room, card, session. After the verification of T4-T7. Route: worker, then inline check with four browsers

## Log

- L1-L4 (user, verbatim): as in S1; "En vivo"; to the flow and its two ways around the key: "A" (ask for the key and then go to the race).
- L5 (measured, headless Chrome on one Mac): PeerJS 1.5.5 (23 kB gz) finds the other browser with its free service; an unordered channel without retries at 20
  messages a second: 1-2 ms, none lost, direct. A slim snapshot of the race is about 500 bytes, 0.08 Mbps at 20 a second.
- L6 (measured): the free relays of PeerJS (`eu-0`/`us-0.turn.peerjs.com`) no longer resolve, so two networks that need a relay do not connect without T3.
- L7 (idea for T4): the host runs the race and sends snapshots; the guest sends its input and draws a little behind.
- L8 (user, verbatim): "Adentro del juego debe aparecer el botón d ecompartir link". So T4-T6 go ahead before the test between two homes.
- L9 (measured): two headless Chromes through the Tailscale address of the Mac connect directly, 2 ms, none lost.
- L10 (found in the browser): the CSP of the site blocked the PeerJS service; the page of the karts alone now allows `0.peerjs.com`.
- L11 (checked, two headless Chromes at 844x390 with touch, through the Tailscale address): invite, link, join, choose, start, the same race and the same results on both, rematch, and the
  other one going on when one closes the page. No page errors. Not checked: real phones, two networks, the share menu of a phone.
- L12 (user, verbatim): "Hasta cuantos me deja compartir? Debería ser el equivalente a los carros". A race has four karts, so four people.
- L13 (independent verification of d35688f..c04bdde): solo race, cup and time trial replay exactly as before (378 runs). Three defects to fix with T8: F1 the sound goes on when a live race
  is hidden; F2 a guest who comes back in another tab before the host notices the dead connection is told "full" for good; F3 `level` from the other browser is not checked to be a string.
  The native review did not finish (a reviewer gave no first output in 120 s): no result.
- L14 (checked, four headless Chromes through the Tailscale address): four in the room, the same race, one leaves and the others go on, the same results, rematch, no page errors. F1 checked
  in the browser, F2 and F3 in the tests. Host upload with three guests: 0.2 Mbps. Solo modes replay as before (324 runs). Only in the tests: a fifth person, one who comes late, the host leaving.
- L15 (independent verification of d899016..57fe9b0): S8, D7 and F1-F3 met; 150 random rooms with lag and loss without a failure; in the browser, a fifth person is told it is full and gets in when a
  place frees, a late one enters the next race, and the guests finish alone when the host closes. One defect, fixed with its test: a guest who leaves a race and says ready at once was stuck in the
  room. The native review timed out again (no first output in 120 s): no result.
- L16 (user, verbatim): "Publicalo". Published to `main` (90885f6, v0.28.0); two browsers raced on the public page. T2 has leave to publish now and waits only for the phones.
