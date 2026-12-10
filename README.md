# Consensus · 컨센서스 · コンセンサス

A web app for a **ranking-consensus game**.

[![Consensus: THINK. TALK. ALIGN. Watch the 23-second video](docs/images/video-thumbnail.jpg)](https://cdn.jsdelivr.net/gh/konobaai/consensus@main/docs/brag.mp4)
<!-- GitHub's own file page won't play the video (it only offers a download), so the link goes through jsDelivr, which serves it as video/mp4. -->

Players join by scanning a QR code and form teams. Each round they rank a list of items on their own (3 min), then agree on one team ranking (5 min). The answers are compared with the correct order and scored.

**Scoring:** 100 points per round, higher is better. The exact correct order scores 100 and the exact reverse scores 0:

```
points = 100 × (1 − Σ|answer rank − correct rank| ÷ max distance)    max distance = ⌊N²/2⌋ for N items
```

A smaller total rank difference means more points, so rankings come out the same as the original "lowest difference wins" rule.

## Screens

| URL | Who | What it does |
|---|---|---|
| `/host?key=ADMIN_KEY` | Host (big screen) | Opens on a title screen ("Made by Jasper"); PLAY goes to the lobby with the QR code and starts the music, and the logo in the lobby's top bar goes back. A refresh stays on the current screen (the music resumes on the next click). Starts rounds. Timers can be extended (+30s / +1min) or ended early. Then: reveal answers → this round's ranking → cumulative standings → next question or end of game (team podium → MVP announcement). The game can also end straight from this round's ranking. Also resets the session. |
| `/topics?key=ADMIN_KEY` | Host | Add, edit, delete and reorder topics (drag ⠿), copy them as JSON, generate topics with AI, upload the MVP announcement picture |
| QR link (`/?s=SESSION_ID`) | Players (phones) | Nickname → create or join a team (can leave while in the lobby) → individual ranking → team ranking (with 🔥 most-disputed items) → results → final results |

### Screenshots

Demo data: 8 teams of 3, two rounds.

**Players' phones**

![Phone screens: ranking alone, agreeing as a team with the most-disputed items, and the score](docs/images/phones.png)

**Big screen**

| Lobby: scan the QR to join | Answer reveal |
|---|---|
| ![Lobby with the join QR code and teams getting ready](docs/images/host-lobby.png) | ![Correct order with the facts](docs/images/host-reveal.png) |
| **Cumulative standings: top 5, who moved** | **MVP announcement** |
| ![Cumulative standings with points gained and rank changes](docs/images/host-standings.png) | ![The herald unrolls a scroll naming the MVP](docs/images/host-mvp.png) |

The MVP screenshot shows the built-in drawn character; at the event it shows the picture uploaded on the topics page (or the local copy in `private/`, see below).

### Game features

- **End early** (지금 종료): during either timer the host can jump straight to the next phase (with a confirm dialog).
- **Leave team** (팀 나가기): lobby only.
  - If the leader leaves, the next member becomes leader.
  - An empty team is deleted if it has no scores yet.
  - An empty team that already has scores stays and keeps its total; rounds played while it is empty count as 0.
- **Most-disputed items** (의견이 가장 갈린 항목): when team discussion starts, each team sees up to 3 items where members' individual ranks differ by 2 or more, with who put them where. This appears only when at least 2 members answered.
- **Results flow:** reveal answers → ranking (tap a team to compare its answer with the correct one) → 다음 ▶ → cumulative standings → next question / end game. The ranking screen also has "게임 종료" (see the tip under End of game).
- **This round's ranking** lists every team. With 6 or more teams it switches to two compact columns with bare-number scores, so up to 16 teams fit on one 1080p screen.
- **Cumulative standings** animate Kahoot-style. Rows start at the previous standings, the round's points are added, and teams slide to their new places.
  - The big screen shows only the top 5 (teams tied at 5th included, up to 8 rows), then "외 N팀 · ほか N チーム" (N more teams).
  - Teams entering or leaving the top 5 slide in from, or out below, the bottom edge.
  - Players' phones reveal their own team's cumulative rank at this point.
- **Individual scores** are calculated every round but shown nowhere until the end of the game. A round a player didn't answer counts as 0.
- **Settings (⚙)** on every phone and on the big screen. Changes apply the moment they are made and are saved per device:
  - **Main language** 한국어 / 日本語: which language is shown large, with the other small underneath. Only that device's screen changes, and nothing is sent to the server.
  - **Show both languages** on/off: off leaves only the main language on screen.
  - **Nickname** (phones): shows the current one and saves a new one. Every screen updates.
  - **Sound** on/off with a volume slider (big screen only).
- **Music and sound effects** play only on the big screen (phones stay silent). Everything is synthesized in the browser with the Web Audio API (`public/sound.js`), so there are no audio files to host or license.
  - Lobby: ① bright pop. Thinking alone and team talk: ② lo-fi café. When team talk is down to 1 minute: ③ tick-tock, which stays even if the host adds time. From "all teams submitted" through the podium and MVP: ⑤ funky quiz show.
  - Tracks fade out and in when they change. The music drops out while sound effects play.
  - Answer reveal: a "ding" as each card appears, climbing in pitch up to 1st place.
  - This round's ranking appears from the bottom team up: the lower teams fly in over a rising "charging gauge", then 3rd and 2nd land with a "ti-ri-ring" each (2nd higher), and 1st with a longer, sparkling "ti-ri-ri-ri-ring".
  - Cumulative standings: a rising "ti-ri-ri-ring" while the totals count up.
  - These results-screen sounds only dip the music.
  - Browsers only allow audio after a click on the page: the PLAY button on the title screen is that click, so the music starts there. The host's confirm boxes are part of the page (not the browser's own pop-ups, which froze the music).

### End of game

Pressing "게임 종료" (end game) runs two screens:

![Team podium with spotlights and confetti](docs/images/host-podium.jpg)

1. **Team podium:**
   - Runners-up (4th, 5th) appear first, then 3rd and 2nd pop up from below, each with a whoosh.
   - The screen dims under a drumroll and two spotlights swing in from the top corners onto 1st place's spot.
   - 1st rises with confetti and a royal brass fanfare that ends in crowd applause and whistles; a round light circle on its column covers the team name, medal and score.
   - The 1st-place team's phones get confetti too (every tied team's).
   - After a few seconds the lights come back up.
2. **MVP announcement** ("다음 ▶ MVP 발표"):
   - A character in a royal robe pops up and calls out "MVP를 발표하노라~! / MVPを発表いたす〜!", then a scroll unrolls.
   - The sound is in the style of daechwita (Korean royal procession music): the yonggo drum plays alone, and the horns (nabal, nagak, taepyeongso) come in with the jing gong and cymbals as the scroll unrolls.
   - The MVP's phone gets confetti too.
   - The scroll shows only the MVP (top individual, or everyone tied for top): nickname, with the team name in small text.
   - **MVP picture:** upload it on the topics page under "MVP 발표 캐릭터". A PNG with a transparent background works best.
   - The picture is stored only in the server's database and served at `/herald-image`. It is never committed to git, because it may show a real person. Keep local copies in `private/`, which is git-ignored.
   - With nothing uploaded, a server running on a computer that has `private/herald.webp` (or `.png` / `.jpg`) uses that picture by default. The live server (built from GitHub) has no such file, so upload the picture there once; it stays in the database through redeploys and session resets.
   - With neither, a drawn king character is shown instead.

Notes:
- **Phones never spoil the big screen.** A team's rank appears on phones only after 1st place has risen on the podium. Individual ranks and the MVP appear only after the scroll has unrolled. The timings are `REVEAL_MS` in `server.js` and must match the animations in `public/host.js`.
- **Keep 1st place a surprise:** after the last question, press "게임 종료" on this round's ranking screen instead of "다음 ▶". The cumulative standings would show who is 1st before the podium.
- **Ended by mistake?** "게임 계속하기" (continue game) goes back to the lobby with all scores kept.

### Design

- **Big screen fits the window:** text is sized by the window's width and height, so every host screen fits a 16:9 or 4:3 screen without scrolling (checked at 1280×720 and 1024×768 with 14 teams and 12-item topics). With 10 or more teams the lobby cards get smaller so the start button stays in view.

- **Style:** follows `references/light-theme-concept.png` from `consensus-app-kit` (Light App Kit 1.0).
  - White background with purple section labels.
  - Lavender panels and rank rows.
  - Yellow / cyan / pink bars and chips (THINK · TALK · ALIGN).
  - Corner circle decorations.
- **Assets:** the logo, icons and a Latin-only subset of Fredoka are in `public/brand/`. The kit folder itself is git-ignored because of its size.
- **Fonts:** every piece of text uses a rounded font.
  - Latin and digits: Fredoka. Korean: Jua. Japanese: M PLUS Rounded 1c (Google Fonts, which downloads only the characters a page uses).
  - Japanese in text with no language tag (nicknames, team names, the topic dropdown) also falls back to M PLUS Rounded.
  - If Google Fonts is blocked, devices fall back to their own fonts (iPhones use the rounded Hiragino Maru Gothic).

## Tech stack

![Tech stack: vanilla JS, SortableJS and Socket.IO on the phones and big screen; Node.js 22, Express 5 and Socket.IO 4 on the server; Neon Postgres; optional Claude API; GitHub and Render for deployment](docs/images/tech-stack.png)

## Run locally

```bash
npm install
npm start
```

- Host screen: http://localhost:3000/host?key=dev (with no `ADMIN_KEY` set, the key is `dev`).
- Phones on the same Wi-Fi join with the QR code, which contains the laptop's LAN address.
- Shorter timers for testing: `INDIVIDUAL_SEC=20 TEAM_SEC=20 npm start` (defaults are 180 and 300 seconds).
- Tests: `npm test`
- Without `DATABASE_URL`, everything is stored in `data/local-db.json` (git-ignored).

## Free deployment (Render + Neon)

Players use different networks (mobile data, roaming), so the app runs in the cloud. Both services are on free plans.

### 1. Push to GitHub

Create a new repository on GitHub, then in this folder:

```bash
git init
git add .
git commit -m "Consensus game"
git branch -M main
git remote add origin https://github.com/<your-account>/consensus.git
git push -u origin main
```

### 2. Neon (database, free, no card needed)

1. Sign up at https://neon.com and create a project. Pick a nearby region, such as `Asia Pacific (Singapore)`.
2. Click **Connect** and copy the `postgresql://...` connection string.
3. The app creates its table on first start.

### 3. Render (server, free)

1. Sign up at https://render.com with your GitHub account.
2. **New → Blueprint**, choose this repository. `render.yaml` creates the service (Node 22, Singapore region).
3. Fill in the environment variables:
   - `ADMIN_KEY`: the host password. **Letters and numbers only**, because it goes in the URL. Example: `hanil2026host`
   - `DATABASE_URL`: the Neon connection string
   - `ANTHROPIC_API_KEY`: optional, can stay empty (see below)
4. When the deploy finishes, open `https://consensus-xxxx.onrender.com/host?key=ADMIN_KEY`.

Every push to `main` redeploys automatically.

**Forgot the admin link?** It is `https://<your-service>.onrender.com/host?key=` followed by your `ADMIN_KEY`. To look up the key: Render dashboard → the consensus service → **Environment** → `ADMIN_KEY`. Changing it there restarts the app and the old link stops working.

### Render free plan notes

- **Sleep:** after 15 minutes without visitors the server sleeps, and waking up takes about a minute. **Open the host screen 5 minutes before the event.** During a game the open connections keep it awake.
- **Restarts:** Render may occasionally restart free servers. Game state is saved in Neon, so phones reconnect automatically and continue where they were.
- **Capacity:** load-tested with 100 players in 15 teams through a full round, every player dragging continuously in both timed phases (far more than real play, where usually one person per team moves items while the team talks).
  - Server CPU: about 3% of one core in solo time and 2.5% in team time (a team move sends teammates only the new order, not a rebuilt screen; before that change team time took 10%); 2–4% for the results steps.
  - Moves were acknowledged in under 4 ms (p95), and updates reached the phones in under 5 ms.
  - The big screen stayed at 120 fps throughout.
  - Live on Render's free plan (Singapore) with the same 100 bots: a drag's round trip was about 85 ms, which is the network. Neither solo nor team time slowed down: 95% of drags were answered within about 95 ms (before teammates got only the new order, 1 team-time drag in 20 took 0.2–0.5 s on the free 0.1 CPU). Results screens reached all 100 phones within about 10 ms of each other.
  - A drag sends updates only to the phones it changes. The worst case sits close to Render's free 0.1 CPU, while normal play uses a fraction of it. Venue Wi-Fi with 100 phones is more likely to be the bottleneck; phones can use mobile data instead.

## AI features

- **No API key (default):**
  - **Topic creation:** on the topics page, "프롬프트 복사" (copy prompt) → paste into a claude.ai chat → paste the reply (JSON) back → review and save.
  - **One-line comments:** fixed Korean/Japanese sentences picked from the score and the "discussion effect" (team score vs. members' average).
- **With `ANTHROPIC_API_KEY`:** Claude writes topics directly, checking the numbers with web search, and writes each team's one-line comment.
  - Create a key at https://platform.claude.com (add credits, then Settings → API Keys).
  - Never put the key in code or on GitHub.
- AI-made topics are saved as "⚠ 검토 필요" (needs review). Check the numbers, then tick "검토 완료" (reviewed).
- Topics carry no separate sources or reference period: conditions that decide the order (year, scope, unit) go in the criterion or the situation.

## Event-day checklist

- [ ] Press "세션 초기화" (reset session) to clear test teams and scores. This makes a new QR code.
- [ ] On the live site, upload the MVP picture on the topics page (`private/herald.png`), if it isn't there yet. A local server uses `private/` by itself.
- [ ] Open the host screen 5 minutes early to wake the server.
- [ ] Check the topic order: topics are asked top to bottom as listed on the topics page (drag ⠿ to reorder); the lobby can also pick another one.
- [ ] Do one rehearsal round with 2–3 phones.
- [ ] Put the big screen's browser in full screen (F11 / ⌃⌘F).
- [ ] Connect the big screen's laptop to the venue speakers, press PLAY on the title screen (the music starts there), and set the volume in ⚙.
- [ ] For a new group of players, press "세션 초기화" again.

## Structure

```
server.js   realtime server (Socket.IO): session state, timers, per-screen views, staged final reveal, MVP picture
game.js     scoring, team starting order, disputed items, tied ranks, cumulative totals, topic checks (test/game.test.js)
db.js       Neon Postgres, or a local JSON file
ai.js       Claude calls (optional)
public/     index.html + play.js (players) · host.html + host.js (big screen) · topics.html + topics.js (topic manager)
            sound.js (music and sound effects) · settings.js (⚙ popup) · common.js (shared helpers, main language)
data/seed-topics.json   3 starter topics
docs/images/            README screenshots and the tech-stack diagram
docs/brag.mp4           23-second intro video (made-up players, drawn MVP character)
private/    the MVP picture (git-ignored, never committed): the default on a computer that has it
```
