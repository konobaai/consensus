import { h, bi, t, syncClock, timer, remaining, itemCard, phaseLabel, inline, section, bars, pair, confetti } from './common.js';
import * as sound from './sound.js';
import { gearButton } from './settings.js';

const key = new URLSearchParams(location.search).get('key') || '';
const socket = io({ auth: { role: 'host', key, origin: location.origin } });
const app = document.getElementById('app');
const ui = { open: new Set() };
let state = null;

socket.on('fatal', () => app.replaceChildren(h('main', { class: 'center' },
  h('h1', null, t('관리자 키가 올바르지 않아요', '管理者キーが正しくありません')),
  h('p', { class: 'muted' }, '/host?key=…'))));
socket.on('state', (s) => { syncClock(s.serverNow); state = s; if (ui.started) render(); });
socket.on('disconnect', () => document.body.classList.add('offline'));
socket.on('connect', () => document.body.classList.remove('offline'));

const emit = (ev, arg) => socket.emit(ev, arg, (r) => { if (!r?.ok) ask(...(r?.error || 'error').split(' / '), false); });

// In-page confirm box. The browser's own confirm()/alert() freezes the page, which stopped the music
// (and some browsers kept it stopped until the next click).
function ask(ko, ja = '', cancel = true) {
  return new Promise((done) => {
    const close = (ok) => { box.remove(); done(ok); };
    const ok = h('button', { class: 'primary', onclick: () => close(true) }, t('확인', 'OK'));
    const box = h('div', { class: 'modal', onkeydown: (e) => e.key === 'Escape' && close(false) },
      h('div', { class: 'card stack ask', role: 'alertdialog' }, h('p', null, t(ko, ja)),
        h('div', { class: 'row' }, cancel && h('button', { onclick: () => close(false) }, t('취소', 'キャンセル')), ok)));
    document.body.append(box);
    ok.focus();
  });
}
const confirmThen = (ko, ja, fn) => ask(ko, ja).then((ok) => ok && fn());

// Music (the big screen is the one on the venue speakers; browsers start it after the first click on the page):
// ① pop in the lobby, ② lo-fi while thinking, ③ ticking once team time is down to 1 minute (kept even if the
// time is extended), ⑤ funky quiz show from "all submitted" through the podium and MVP.
sound.setupSound({ defaultOn: true });
function music() {
  const s = state;
  if (!ui.started) return null; // silent on the title screen
  if (s.phase !== 'team') ui.ticking = false;
  else if (remaining(s.round.endsAt) <= 60000) ui.ticking = true;
  return { lobby: 'pop', individual: 'lofi', team: ui.ticking ? 'tick' : 'lofi' }[s.phase] ?? 'funk';
}
setInterval(() => state && sound.bgm(music()), 500); // the 1-minute mark comes with no state update

// Title screen when the host page opens, before the QR lobby. PLAY enters the game and starts the music:
// browsers only allow audio after a click on the page, and this is that click.
function titleScreen() {
  const play = h('button', {
    class: 'play-btn', autofocus: true,
    onclick: () => { ui.started = true; sessionStorage.setItem('started', '1'); if (state) render(); else app.replaceChildren(h('main', { class: 'center' }, h('p', null, 'Loading…'))); },
  }, h('span', { class: 'play-icon', 'aria-hidden': 'true' }), 'PLAY');
  return h('main', { class: 'title-screen' },
    h('div', { class: 'logo-wrap' },
      h('img', { class: 'burst', src: '/brand/burst.svg', alt: '' }),
      h('img', { class: 'logo', src: '/brand/logo-primary.svg', alt: 'Consensus' })),
    h('p', { class: 'tagline-en' }, 'THINK. TALK. ALIGN.'),
    h('p', { class: 'subtitle' }, inline('순위 합의 게임', '順位合意ゲーム')),
    h('span', { class: 'tag' }, "LET'S AGREE!"),
    play,
    h('p', { class: 'made-by' }, 'Made by ', h('b', null, 'Jasper')));
}
function showTitle() {
  ui.started = false;
  sessionStorage.removeItem('started');
  sound.bgm(null);
  app.replaceChildren(titleScreen());
  app.querySelector('.play-btn').focus(); // Enter or Space works too
}
// Opening the page shows the title; a refresh after PLAY goes straight back to the current screen (sessionStorage
// lasts for this tab only). Music then waits for the first click anywhere, as browsers require.
if (sessionStorage.getItem('started')) ui.started = true; else showTitle();

function render() {
  const s = state;
  if (s.phase !== 'final') ui.final = null; // so the end-of-game show plays again next time
  sound.bgm(music());
  const view = { lobby, individual: playing, team: playing, submitted, reveal, ranking, standings, final }[s.phase];
  app.replaceChildren(h('div', { class: `host-wrap phase-${s.phase}` },
    h('header', { class: 'host-bar' },
      s.phase === 'lobby' // in the lobby the logo goes back to the title screen
        ? h('button', { class: 'logo-btn', onclick: showTitle, title: '타이틀 · タイトル' }, h('img', { class: 'logo-sm', src: '/brand/logo-primary.svg', alt: 'Consensus' }))
        : h('img', { class: 'logo-sm', src: '/brand/logo-primary.svg', alt: 'Consensus' }),
      s.round ? h('span', { class: 'pill' }, t(`${s.round.no}번 문제`, `第${s.round.no}問`)) : null,
      phaseLabel(s.phase),
      h('span', { class: 'spacer' }),
      h('a', { class: 'link-btn', href: `/topics?key=${encodeURIComponent(key)}`, target: '_blank' }, t('주제 관리', 'トピック管理')),
      h('button', {
        class: 'danger small',
        onclick: () => confirmThen('세션을 초기화할까요? 팀·점수가 모두 지워지고 새 QR이 만들어집니다.', 'セッションをリセットしますか?チームと点数が消え、新しいQRが作られます。', () => emit('reset')),
      }, t('세션 초기화', 'リセット')),
      gearButton({ sound, onLang: render }),
    ),
    view(),
  ));
}

function lobby() {
  const s = state;
  const ready = s.teams.filter((x) => x.ready).length;
  const topic = s.topics.find((x) => x.id === s.selectedTopicId);
  const start = () => (topic && !topic.reviewed
    ? confirmThen('검토되지 않은 주제예요. 그래도 시작할까요?', '未確認のトピックです。開始しますか?', () => emit('start'))
    : emit('start'));
  return h('main', { class: 'lobby' },
    h('section', { class: 'qr-box card' },
      h('div', { class: 'card-head' }, h('span', { class: 'section-pill' }, inline('QR로 참가', 'QRで参加')), h('span', { class: 'chip' }, `👤 ${s.playerCount}`)),
      s.qr ? h('img', { src: s.qr, alt: 'QR' }) : null,
      h('div', { class: 'join-url' }, s.joinUrl),
      bars(),
    ),
    h('section', { class: 'lobby-side' },
      h('div', { class: 'lobby-hero' },
        h('img', { class: 'burst', src: '/brand/burst.svg', alt: '' }),
        h('span', { class: 'tag' }, "LET'S AGREE!"),
        h('p', { class: 'tagline-en' }, 'THINK. TALK. ALIGN.')),
      h('div', { class: 'section' }, h('span', { class: 'section-pill' }, inline('팀', 'チーム')), h('span', { class: 'chip' }, inline(`준비 ${ready}/${s.teams.length}`, `準備 ${ready}/${s.teams.length}`))),
      s.teams.length
        ? h('ul', { class: 'team-grid' }, s.teams.map((x) => h('li', { class: x.ready ? 'is-ready' : '' },
          h('strong', null, x.name), h('span', { class: 'chip' }, `👤 ${x.members}`), x.ready ? h('span', { class: 'ready-dot' }, '✓') : null)))
        : h('p', { class: 'muted' }, t('팀을 기다리는 중…', 'チームを待っています…')),
      h('div', { class: 'start-box panel' },
        h('label', null, t(`${s.nextRoundNo}번 문제 주제`, `第${s.nextRoundNo}問のトピック`)),
        h('select', { onchange: (e) => emit('selectTopic', { id: e.target.value }) },
          !s.topics.length ? h('option', null, '—') : null,
          s.topics.map((x) => h('option', { value: x.id, selected: x.id === s.selectedTopicId },
            `${x.reviewed ? '' : '⚠ '}${pair(x.title.ko, x.title.ja, ' / ')} (${x.count})`))),
        h('button', { class: 'primary big', disabled: !s.teams.length || !topic, onclick: start }, t('시작', 'スタート')),
        s.nextRoundNo > 1 ? endButton() : null,
      ),
    ),
  );
}

const endButton = () => h('button', {
  onclick: () => confirmThen('게임을 끝내고 최종 결과(팀·개인 랭킹)를 발표할까요?', 'ゲームを終了して最終結果(チーム・個人ランキング)を発表しますか?', () => emit('end')),
}, t('🏁 게임 종료 · 최종 결과', '🏁 ゲーム終了・最終結果'));

function topicBlock(topic, short = false) {
  return h('section', { class: 'host-topic' },
    h('h1', null, bi(topic.title)),
    short ? null : h('p', { class: 'situation' }, bi(topic.situation)),
    h('p', { class: 'criterion' }, '📏 ', bi(topic.criterion)),
  );
}

function playing() {
  const { round, phase, teams } = state;
  return h('main', { class: 'playing' },
    h('div', { class: 'play-top' },
      topicBlock(round.topic),
      h('div', { class: 'timer-box card' },
        h('div', { class: 'card-head' }, phaseLabel(phase), phase === 'individual' ? h('span', { class: 'chip cyan' }, 'THINK') : h('span', { class: 'chip pink' }, 'TALK')),
        timer(round.endsAt),
        h('div', { class: 'row' },
          h('button', { onclick: () => emit('extend', { seconds: 30 }) }, '+30s'),
          h('button', { onclick: () => emit('extend', { seconds: 60 }) }, '+1min')),
        h('button', {
          class: 'danger skip',
          onclick: () => (phase === 'individual'
            ? confirmThen('개인 시간을 지금 끝내고 팀 토론으로 넘어갈까요?', '個人の時間を今終えて、チームの話し合いに進みますか?', () => emit('skip'))
            : confirmThen('팀 토론을 지금 끝내고 답을 제출할까요?', 'チームの話し合いを今終えて、答えを提出しますか?', () => emit('skip'))),
        }, t('⏭ 지금 종료', '⏭ 今すぐ終了')),
      ),
    ),
    h('ul', { class: 'rank-list nonum item-grid' }, round.topic.items.map((i) => itemCard(i))),
    h('p', { class: 'muted center-text' }, phase === 'individual'
      ? t('지금은 각자 혼자 생각하는 시간이에요.', '今はひとりで考える時間です。')
      : t(`${teams.length}개 팀이 토론 중이에요.`, `${teams.length}チームが話し合い中です。`)),
  );
}

function submitted() {
  return h('main', { class: 'center' },
    h('section', { class: 'panel center-text submitted-panel' },
      h('span', { class: 'chip yellow' }, 'ALIGN'),
      h('div', { class: 'big-emoji' }, '📮'),
      h('h1', null, t('모든 팀 제출 완료!', '全チーム提出完了!')),
      h('p', null, bi(state.round.topic.title)),
      h('button', { class: 'primary big', onclick: () => emit('reveal') }, t('결과 발표', '結果発表'))),
  );
}

function reveal() {
  const { round, answer } = state;
  const key = `${state.sessionId}:${round.no}`; // round numbers start over after a session reset
  const animate = ui.revealed !== key; // play the countdown reveal once, not on every refresh
  ui.revealed = key;
  if (animate) sound.sfx('dings', answer.items.length, 0.35); // a rising "ding" as each card appears (same 0.35 s apart)
  return h('main', { class: 'reveal' },
    topicBlock(round.topic, true), // short header so all answers fit one screen
    h('ol', {
      class: `rank-list answer-list${answer.items.length > 5 ? ' two-col' : ''}`, // two columns keep 6+ answers on one screen
      style: `grid-template-rows: repeat(${Math.ceil(answer.items.length / 2)}, auto)`,
    }, answer.items.map((it, i) =>
      h('li', { class: animate ? 'item reveal-in' : 'item', style: `animation-delay:${(answer.items.length - 1 - i) * 0.35}s` },
        h('div', { class: 'item-body' },
          it.image ? h('img', { class: 'thumb', src: it.image, alt: '' }) : it.emoji ? h('span', { class: 'emoji' }, it.emoji) : null,
          h('div', { class: 'item-text' }, bi(it.name)),
          it.fact ? h('div', { class: 'fact' }, bi(it.fact)) : null)))),
    answer.type === 'judgment' ? h('p', { class: 'muted center-text' },
      t('설정된 상황에 따른 기준 순위이며, 절대적인 정답은 아닙니다.', '設定された状況に基づく基準順位で、絶対的な正解ではありません。')) : null,
    h('footer', { class: 'sources' },
      h('div', null, t('기준', '基準'), ': ', inline(answer.asOf.ko, answer.asOf.ja)),
      h('div', null, answer.sources.map((src) => h('a', { href: src.url, target: '_blank', rel: 'noopener' }, src.label)))),
    h('div', { class: 'center-text' }, h('button', { class: 'primary big', onclick: () => emit('ranking') }, t('결과 확인', '結果を見る'))),
  );
}

// Step 1 of the results: this round's team ranking (tap a team for its answer vs the correct one).
function ranking() {
  const r = state.ranking;
  if (ui.rankingRound !== `${state.sessionId}:${state.round.no}`) { // each new round opens with all teams folded, revealed bottom-up
    ui.rankingRound = `${state.sessionId}:${state.round.no}`;
    ui.open.clear();
    ui.rankShow = rankShow(r.round);
  }
  ui.board = null; // so entering the standings plays the animation again
  const wide = isWide(r.round);
  return h('main', { class: 'ranking' },
    h('h1', { class: 'center-text' }, bi(state.round.topic.title)),
    section('이번 문제 순위', '今回の順位'),
    h('ul', { class: `rank-rows${wide ? ' two-col' : ''}`, style: wide ? `grid-template-rows: repeat(${Math.ceil(r.round.length / 2)}, auto)` : null },
      r.round.map((e) => teamRow(e, wide, ui.rankShow))),
    // 게임 종료 here too: after the last question the host can skip the cumulative standings, which would show 1st place before the podium
    h('div', { class: 'row actions' }, h('button', { class: 'primary big', onclick: () => emit('standings') }, t('다음 ▶', '次へ ▶')), endButton()),
  );
}

// Step 2: cumulative standings, animated. The board is built once per visit so state updates don't restart it.
function standings() {
  const r = state.ranking;
  if (ui.board?.round !== state.round.no) ui.board = { round: state.round.no, el: board(r.total, r.rounds === 1) };
  return h('main', { class: 'ranking' }, // no topic title: the standings span every round, and a tie at 5th needs the room
    section(`누적 순위 (${r.rounds}문제)`, `累計順位(${r.rounds}問)`),
    ui.board.el,
    h('div', { class: 'row actions' },
      h('button', { onclick: () => emit('ranking') }, t('← 이번 문제', '← 今回')),
      h('button', { class: 'primary big', onclick: () => emit('next') }, t('다음 문제', '次の問題')),
      endButton()),
  );
}

const medalText = (rank) => (rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `${rank}`);
const medal = (rank) => h('span', { class: 'medal' }, medalText(rank));
// This round's ranking with more than 5 teams: two compact columns with bare-number scores, so up to 16 teams fit one 1080p screen.
const isWide = (list) => list.length > 5;
const scoreText = (n, wide) => (wide ? `${n}` : t(`${n}점`, `${n}点`));

// Kahoot-style board of the top 5: rows start at last round's standings, the round's points pop in,
// totals count up while rows slide to their new places, then ▲/▼ shows who moved.
// Teams entering or leaving the top 5 slide in from / out past the clipped bottom edge; the rest are only counted.
// After round 1 there are no earlier standings: rows start at 0 with no medal and no ▲/▼.
function board(total, first) {
  const top = total.filter((e) => e.rank <= 5).length; // a tie at 5th can show one or two more
  const list = h('ol', { class: 'board', style: `--n:${top}` });
  for (const [i, e] of total.entries()) {
    if (i >= top && e.prevPos >= top) continue; // never on screen
    const rank = medal(first ? '' : e.prevRank);
    const score = h('span', { class: 'score' }, scoreText(e.prevScore));
    const moved = first ? 0 : e.prevRank - e.rank;
    const li = h('li', { class: `rank-row board-row${moved > 0 ? ' climb' : ''}`, style: `--i:${Math.min(e.prevPos, top)}` },
      rank, h('strong', null, e.name),
      h('span', { class: 'gain' }, `+${e.score - e.prevScore}`),
      score,
      first ? null : h('span', { class: `move ${moved > 0 ? 'up' : moved < 0 ? 'down' : ''}` }, moved > 0 ? `▲${moved}` : moved < 0 ? `▼${-moved}` : '–'));
    list.append(li);
    setTimeout(() => li.classList.add('gained'), 500);
    setTimeout(() => {
      li.style.setProperty('--i', Math.min(i, top));
      const t0 = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - t0) / 1200);
        score.replaceChildren(scoreText(Math.round(e.prevScore + (e.score - e.prevScore) * p)));
        if (p < 1) requestAnimationFrame(step);
        else { rank.textContent = medalText(e.rank); li.classList.remove('climb'); li.classList.add('moved'); } // drop the lifted shadow once it lands
      };
      requestAnimationFrame(step);
    }, 1400);
  }
  setTimeout(() => sound.sfx('count', 1.2), 1400); // one "ti-ri-ri-ring" while every total counts up
  const more = total.length - top;
  return [list, more > 0 ? h('p', { class: 'more-teams' }, inline(`외 ${more}팀`, `ほか ${more}チーム`)) : null];
}

// End of game, two screens: team podium -> (다음) -> MVP announcement. Each screen is built once and
// animated by timers that only add classes, so a state update mid-show neither restarts nor breaks it.
function final() {
  const f = state.final;
  const key = `${f.rounds}:${f.step}`;
  if (ui.final?.key !== key) ui.final = { key, el: f.step === 'mvp' ? mvpShow(f) : podium(f) };
  return ui.final.el;
}

const later = (ms, fn) => setTimeout(fn, ms);
const resumeButton = () => h('button', { onclick: () => emit('resume') }, t('← 게임 계속하기', '← ゲームを続ける'));
const pts = (n) => t(`${n}점`, `${n}点`);

// Kahoot-style podium: runners-up, then 3rd and 2nd pop up from below (whoosh); the screen dims under a drumroll,
// spotlights swing in from both sides and 1st rises with confetti and a fanfare; a few seconds later the lights come back up.
// Timing matches REVEAL_MS.teams in server.js (phones show team ranks once 1st is up).
function podium(f) {
  const slot = (e, place) => e && h('div', { class: `podium-col p${place}` },
    place === 1 && h('div', { class: 'pool' }), // spotlight circle: rises with the column, lights name, medal and score
    h('div', { class: 'podium-name' }, e.name),
    h('div', { class: 'podium-block' },
      h('span', { class: `medal-disc m${Math.min(e.rank, 4)}` }, `${e.rank}`),
      h('div', { class: 'podium-score' }, pts(e.score))));
  const [first, second, third, ...rest] = f.teams;
  const cols = { 1: slot(first, 1), 2: slot(second, 2), 3: slot(third, 3) };
  const runners = rest.length ? h('div', { class: 'runners' }, h('span', { class: 'runners-title' }, 'RUNNERS-UP'),
    rest.map((e) => h('span', { class: 'runner' }, h('b', null, `${e.rank}`), h('strong', null, e.name), h('span', { class: 'score' }, pts(e.score))))) : null;
  const el = h('main', { class: 'final podium-screen' },
    h('div', { class: 'fx', 'aria-hidden': 'true' }, h('div', { class: 'beam left' }), h('div', { class: 'beam right' })),
    h('h1', { class: 'center-text' }, '🏁 ', inline('최종 팀 순위', '最終チーム順位'), h('small', { class: 'muted' }, inline(`${f.rounds}문제 누적`, `${f.rounds}問の累計`))),
    h('div', { class: 'podium' }, cols[2], cols[1], cols[3]),
    runners,
    h('div', { class: 'row actions' }, resumeButton(),
      h('button', { class: 'primary big', onclick: () => emit('mvp') }, t('다음 ▶ MVP 발표', '次へ ▶ MVP発表'))));
  later(300, () => runners?.classList.add('up'));
  later(900, () => sound.duck(6)); // music stays down from the first rise to the fanfare (which then holds it down itself)
  const up = (place, ms, high) => cols[place] && later(ms, () => { cols[place].classList.add('up'); sound.sfx('rise', high); });
  up(3, 1000, false);
  up(2, 2600, true);
  later(4200, () => { el.classList.add('dim'); if (cols[1]) sound.sfx('drumroll', 2.4); });
  later(4700, () => { if (cols[1]) aimBeams(el, cols[1], false); el.classList.add('spot'); }); // swing onto 1st's floor spot
  later(6600, () => {
    if (cols[1]) { el.classList.add('follow'); aimBeams(el, cols[1], true); cols[1].classList.add('up'); sound.sfx('fanfare'); } // rise together
    confetti(el);
  });
  new Image().src = '/herald-image'; // warm the cache for the MVP screen
  later(12000, () => el.classList.remove('dim', 'spot'));
  return el;
}

// Point both spotlight beams at the light circle on 1st place's column. The column waits at translateY(60%)
// until it rises; `lifted` aims at where the circle will be once it is up. Only transforms animate (smooth on
// a big screen): the beams are cut to the risen distance and fade out at the tip under the circle.
function aimBeams(el, col, lifted) {
  const pool = col.querySelector('.pool'), r = col.getBoundingClientRect();
  const tx = r.left + r.width / 2, low = r.top + pool.offsetTop + pool.offsetHeight / 2, up = low - 0.6 * col.offsetHeight;
  for (const b of el.querySelectorAll('.beam')) { // beams sit in a fixed full-screen layer, so offsets are viewport px
    const ox = b.offsetLeft + b.offsetWidth / 2, oy = b.offsetTop;
    const dy = (lifted ? up : low) - oy;
    b.style.setProperty('--a', `${(-Math.atan2(tx - ox, dy) * 180) / Math.PI}deg`);
    b.style.setProperty('--len', `${Math.round(Math.hypot(tx - ox, up - oy))}px`);
  }
}

// MVP announcement: a court herald pops up with a rolled scroll, calls out, and unrolls it to reveal
// the MVP (only the MVP is named). Timing matches REVEAL_MS.mvp in server.js.
function mvpShow(f) {
  const scroll = h('div', { class: 'scroll' },
    h('div', { class: 'paper' },
      h('div', { class: 'decree-head' }, '👑 MVP'),
      f.mvp.length
        ? [f.mvp.map((e) => h('div', { class: 'decree-name' }, h('strong', null, e.name), h('small', null, e.team))),
          h('div', { class: 'decree-score' }, pts(f.mvp[0].score))]
        : h('p', { class: 'muted' }, t('개인 기록이 없어요', '個人の記録はありません'))),
    h('span', { class: 'roller l' }), h('span', { class: 'roller r' }));
  const bubble = h('div', { class: 'bubble' }, t('MVP를 발표하노라~!', 'MVPを発表いたす〜!'));
  const stage = h('div', { class: 'stage' }, bubble, herald(), scroll);
  const el = h('main', { class: 'final mvp-screen' }, stage,
    h('div', { class: 'row actions' }, resumeButton()));
  sound.sfx('daechwita'); // drums from the start; the horns come in as the scroll opens (2.2 s)
  later(200, () => stage.classList.add('up'));
  later(1100, () => bubble.classList.add('up'));
  later(2200, () => scroll.classList.add('open'));
  later(3000, () => confetti(el));
  return el;
}

// The herald: the illustration uploaded on the topics page (/herald-image, kept in the database, never in git),
// or, when there is none, the drawn king below.
function herald() {
  const img = h('img', { class: 'herald herald-img', src: '/herald-image', alt: '' });
  img.addEventListener('error', () => img.replaceWith(drawnHerald()));
  return img;
}

// Drawn fallback: a king in a red dragon robe (gold roundels on chest and shoulders) and a black ikseongwan hat.
function drawnHerald() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs, ...kids) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); e.append(...kids); return e; };
  const grad = (id, type, stops, attrs = {}) => svg(`${type}Gradient`, { id, ...attrs }, ...stops.map(([o, c]) => svg('stop', { offset: o, 'stop-color': c })));
  const roundel = (cx, cy, r) => svg('g', null,
    svg('circle', { cx, cy, r, fill: 'url(#hGold)', stroke: '#9C6B12', 'stroke-width': 1.5 }),
    svg('circle', { cx, cy, r: r * 0.72, fill: 'none', stroke: '#B8860B', 'stroke-width': 1.2 }),
    svg('path', { d: `M${cx} ${cy - r * 0.5} Q${cx + r * 0.12} ${cy - r * 0.12} ${cx + r * 0.5} ${cy} Q${cx + r * 0.12} ${cy + r * 0.12} ${cx} ${cy + r * 0.5} Q${cx - r * 0.12} ${cy + r * 0.12} ${cx - r * 0.5} ${cy} Q${cx - r * 0.12} ${cy - r * 0.12} ${cx} ${cy - r * 0.5} Z`, fill: '#B8860B' }));
  const face = svg('g', null,
    svg('ellipse', { cx: 130, cy: 128, rx: 54, ry: 70, fill: '#FFE0C2' }),
    svg('ellipse', { cx: 112, cy: 132, rx: 5, ry: 6.5, fill: '#20113D' }), svg('ellipse', { cx: 148, cy: 132, rx: 5, ry: 6.5, fill: '#20113D' }),
    svg('circle', { cx: 100, cy: 150, r: 8, fill: '#FF4FA0', opacity: 0.3 }), svg('circle', { cx: 160, cy: 150, r: 8, fill: '#FF4FA0', opacity: 0.3 }),
    svg('path', { d: 'M118 166 Q130 178 142 166', fill: 'none', stroke: '#B0234F', 'stroke-width': 4, 'stroke-linecap': 'round' }));
  return svg('svg', { class: 'herald', viewBox: '0 0 260 260', 'aria-hidden': 'true' },
    svg('defs', null,
      grad('hRobe', 'linear', [['0', '#D9263F'], ['1', '#9E1028']], { x1: 0, y1: 0, x2: 0, y2: 1 }),
      grad('hGold', 'radial', [['0', '#FFE7A0'], ['0.7', '#F2C14E'], ['1', '#D49A1F']]),
      grad('hHat', 'linear', [['0', '#3A2C46'], ['1', '#120C18']], { x1: 0, y1: 0, x2: 0, y2: 1 })),
    svg('path', { d: 'M66 96 Q62 60 130 56 Q198 60 194 96 L198 196 Q130 210 62 196 Z', fill: '#2E2026' }), // long hair behind the face
    face,
    // robe: shoulders, white crossed collar, gold roundels
    svg('path', { d: 'M18 260 Q22 204 82 194 L178 194 Q238 204 242 260 Z', fill: 'url(#hRobe)' }),
    svg('path', { d: 'M100 194 L130 236 L160 194 Z', fill: '#FFFDF7' }),
    svg('path', { d: 'M100 194 L130 236 L160 194', fill: 'none', stroke: '#F2C14E', 'stroke-width': 3 }),
    svg('path', { d: 'M116 194 L142 226', stroke: '#C9B9A6', 'stroke-width': 2 }),
    roundel(58, 222, 17), roundel(202, 222, 17), roundel(130, 254, 19),
    // ikseongwan: two upright lobes at the back, rounded cap, gold trims
    svg('circle', { cx: 106, cy: 30, r: 17, fill: 'url(#hHat)' }), svg('circle', { cx: 154, cy: 30, r: 17, fill: 'url(#hHat)' }),
    svg('path', { d: 'M62 92 Q58 34 130 30 Q202 34 198 92 Z', fill: 'url(#hHat)' }),
    svg('path', { d: 'M86 40 Q130 30 174 40', fill: 'none', stroke: '#F2C14E', 'stroke-width': 3 }),
    svg('rect', { x: 125, y: 33, width: 3, height: 56, fill: '#F2C14E' }), svg('rect', { x: 132, y: 33, width: 3, height: 56, fill: '#F2C14E' }),
    svg('rect', { x: 61, y: 84, width: 138, height: 9, rx: 4, fill: 'url(#hGold)' }),
    svg('ellipse', { cx: 102, cy: 52, rx: 16, ry: 7, fill: '#fff', opacity: 0.14 }));
}


// This round's ranking appears from the bottom team up: the lower teams fly in quickly over a rising "gauge" sound,
// then 3rd, 2nd and 1st (tied teams together) each land with a chime, higher each time; 1st gets a special one.
// Returns when each row appears (ms after t0), so a re-render mid-show keeps every row on its own schedule.
function rankShow(list) {
  const at = {}, low = list.filter((e) => e.rank > 3).reverse(); // bottom team first
  const step = low.length ? Math.min(110, 1300 / low.length) : 0;
  low.forEach((e, k) => { at[e.id] = 200 + k * step; });
  if (low.length) later(200, () => sound.sfx('gauge', (low.length * step) / 1000, low.length));
  let t = 200 + low.length * step + 400;
  const top = [3, 2, 1].map((rank) => list.filter((e) => e.rank === rank)).filter((g) => g.length);
  for (const g of top) {
    for (const e of g) at[e.id] = t;
    const rank = g[0].rank;
    later(t, () => sound.sfx(rank === 1 ? 'chime1' : 'chime', rank === 2));
    t += rank === 2 ? 1000 : 750; // a longer pause before 1st
  }
  return { t0: performance.now(), at };
}

function teamRow(e, wide, show) {
  const open = ui.open.has(e.id);
  const toggle = () => { open ? ui.open.delete(e.id) : ui.open.add(e.id); render(); };
  const wait = show ? show.at[e.id] - (performance.now() - show.t0) : 0;
  return h('li', { class: [open ? 'open' : '', wait > 0 ? `rank-in${e.rank <= 3 ? ' top' : ''}` : ''].join(' ').trim(), style: wait > 0 ? `animation-delay:${Math.round(wait)}ms` : null },
    h('button', { class: 'rank-row', onclick: toggle },
      medal(e.rank), h('strong', null, e.name), h('span', { class: 'score' }, scoreText(e.score, wide)), h('span', { class: 'chev' }, open ? '▲' : '▼')),
    open && h('div', { class: 'detail' },
      h('table', null,
        h('thead', null, h('tr', null, h('th', null, t('항목', '項目')), h('th', null, t('팀', 'チーム')), h('th', null, t('정답', '正解')), h('th', null, t('차이', '差')))),
        h('tbody', null, e.rows.map((x) => h('tr', { class: x.diff === 0 ? 'hit' : '' },
          h('td', null, x.emoji ? `${x.emoji} ` : '', bi(x.name)), h('td', null, x.team), h('td', null, x.answer), h('td', null, x.diff === 0 ? '✓' : x.diff))))),
      e.indivAvg != null ? h('p', { class: 'muted' },
        t(`팀원 개인 평균 ${e.indivAvg.toFixed(1)}점 → 팀 ${e.score}점`, `メンバー個人平均 ${e.indivAvg.toFixed(1)}点 → チーム ${e.score}点`)) : null,
      e.comment ? h('blockquote', { class: 'comment' }, '💬 ', bi(e.comment)) : null),
  );
}
