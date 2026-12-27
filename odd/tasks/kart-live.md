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

## Tasks

- [x] T1 (S4) The gift goes on to the page that was asked for. Route: inline
- [ ] T2 (S6) Measure a real connection between two homes with the test page. Blocked: the owner's two phones, and leave to put the page on the site
- [ ] T3 (S6) A relay for the networks that cannot be joined. Blocked: T2, and an account of the owner (Cloudflare or another)
- [ ] T4 (S5) Two human karts in the rules: input per kart, snapshots, who hosts. Blocked: T2
- [ ] T5 (S2, S3, S5, S6) Room, invitation, race, rematch. Blocked: T4
- [ ] T6 Two browsers and two phones. Blocked: T5

## Log

- L1-L4 (user, verbatim): as in S1; "En vivo"; to the flow and its two ways around the key: "A" (ask for the key and then go to the race).
- L5 (measured, headless Chrome on one Mac): PeerJS 1.5.5 (23 kB gz) finds the other browser with its free service; an unordered channel without retries at 20
  messages a second: 1-2 ms, none lost, direct. A slim snapshot of the race is about 500 bytes, 0.08 Mbps at 20 a second.
- L6 (measured): the free relays of PeerJS (`eu-0`/`us-0.turn.peerjs.com`) no longer resolve, so two networks that need a relay do not connect without T3.
- L7 (idea for T4): the host runs the race and sends snapshots; the guest sends its input and draws a little behind.
