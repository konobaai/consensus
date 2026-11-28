import { h, bi, t, syncClock, timer, itemCard, phaseLabel, inline, section, bars } from './common.js';

const key = new URLSearchParams(location.search).get('key') || '';
const socket = io({ auth: { role: 'host', key, origin: location.origin } });
const app = document.getElementById('app');
const ui = { open: new Set() };
let state = null;

socket.on('fatal', () => app.replaceChildren(h('main', { class: 'center' },
  h('h1', null, t('관리자 키가 올바르지 않아요', '管理者キーが正しくありません')),
  h('p', { class: 'muted' }, '/host?key=…'))));
socket.on('state', (s) => { syncClock(s.serverNow); state = s; render(); });
socket.on('disconnect', () => document.body.classList.add('offline'));
socket.on('connect', () => document.body.classList.remove('offline'));

const emit = (ev, arg) => socket.emit(ev, arg, (r) => { if (!r?.ok) alert(r?.error || 'error'); });

function render() {
  const s = state;
  const view = { lobby, individual: playing, team: playing, submitted, reveal, ranking, standings, final }[s.phase];
  app.replaceChildren(h('div', { class: `host-wrap phase-${s.phase}` },
    h('header', { class: 'host-bar' },
      h('img', { class: 'logo-sm', src: '/brand/logo-primary.svg', alt: 'Consensus' }),
      s.round ? h('span', { class: 'pill' }, t(`${s.round.no}번 문제`, `第${s.round.no}問`)) : null,
      phaseLabel(s.phase),
      h('span', { class: 'spacer' }),
      h('a', { href: `/topics?key=${encodeURIComponent(key)}`, target: '_blank' }, t('주제 관리', 'トピック管理')),
      h('button', {
        class: 'danger small',
        onclick: () => confirm('세션을 초기화할까요? 팀·점수가 모두 지워지고 새 QR이 만들어집니다.\nセッションをリセットしますか?チームと点数が消え、新しいQRが作られます。') && emit('reset'),
      }, t('세션 초기화', 'リセット')),
    ),
    view(),
  ));
}

function lobby() {
  const s = state;
  const ready = s.teams.filter((x) => x.ready).length;
  const topic = s.topics.find((x) => x.id === s.selectedTopicId);
  const start = () => {
    if (topic && !topic.reviewed && !confirm('검토되지 않은 주제예요. 그래도 시작할까요?\n未確認のトピックです。開始しますか?')) return;
    emit('start');
  };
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
            `${x.reviewed ? '' : '⚠ '}${x.title.ko} / ${x.title.ja} (${x.count})`))),
        h('button', { class: 'primary big', disabled: !s.teams.length || !topic, onclick: start }, t('시작', 'スタート')),
        s.nextRoundNo > 1 ? endButton() : null,
      ),
    ),
  );
}

const endButton = () => h('button', {
  onclick: () => confirm('게임을 끝내고 최종 결과(팀·개인 랭킹)를 발표할까요?\nゲームを終了して最終結果(チーム・個人ランキング)を発表しますか?') && emit('end'),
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
          onclick: () => confirm(phase === 'individual'
            ? '개인 시간을 지금 끝내고 팀 토론으로 넘어갈까요?\n個人の時間を今終えて、チームの話し合いに進みますか?'
            : '팀 토론을 지금 끝내고 답을 제출할까요?\nチームの話し合いを今終えて、答えを提出しますか?') && emit('skip'),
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
  const animate = ui.revealed !== round.no; // play the countdown reveal once, not on every refresh
  ui.revealed = round.no;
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
      h('div', null, t('기준', '基準'), ': ', answer.asOf.ko, ' / ', answer.asOf.ja),
      h('div', null, answer.sources.map((src) => h('a', { href: src.url, target: '_blank', rel: 'noopener' }, src.label)))),
    h('div', { class: 'center-text' }, h('button', { class: 'primary big', onclick: () => emit('ranking') }, t('랭킹 보기', 'ランキングを見る'))),
  );
}

// Step 1 of the results: this round's team ranking (tap a team for its answer vs the correct one).
function ranking() {
  const r = state.ranking;
  if (ui.rankingRound !== state.round.no) { // each new round opens with all teams folded
    ui.rankingRound = state.round.no;
    ui.open.clear();
  }
  ui.board = null; // so entering the standings plays the animation again
  const wide = isWide(r.round);
  return h('main', { class: 'ranking' },
    h('h1', { class: 'center-text' }, bi(state.round.topic.title)),
    section('이번 문제 순위', '今回の順位'),
    h('ul', { class: `rank-rows${wide ? ' two-col' : ''}`, style: wide ? `grid-template-rows: repeat(${Math.ceil(r.round.length / 2)}, auto)` : null },
      r.round.map((e) => teamRow(e, wide))),
    h('div', { class: 'row actions' }, h('button', { class: 'primary big', onclick: () => emit('standings') }, t('다음 ▶', '次へ ▶'))),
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
        else { rank.textContent = medalText(e.rank); li.classList.add('moved'); }
      };
      requestAnimationFrame(step);
    }, 1400);
  }
  const more = total.length - top;
  return [list, more > 0 ? h('p', { class: 'more-teams' }, inline(`외 ${more}팀`, `ほか ${more}チーム`)) : null];
}

function final() {
  const f = state.final;
  const animate = ui.finalShown !== f.rounds; // play once; later state updates show it settled
  ui.finalShown = f.rounds;
  // Reveal from last place up, like a podium countdown.
  const rows = (list) => list.map((e, i) => h('li', {
    class: `rank-row${animate ? ' reveal-in' : ''}`, style: `animation-delay:${(list.length - 1 - i) * 0.3}s`,
  }, medal(e.rank), h('strong', null, e.name, e.team ? h('small', { class: 'muted' }, ` ${e.team}`) : null),
  h('span', { class: 'score' }, t(`${e.score}점`, `${e.score}点`))));
  const mvp = f.players.filter((e) => e.rank === 1);
  const last = Math.max(f.teams.length, f.players.length) * 0.3 + 0.4;
  return h('main', { class: 'final' },
    h('h1', { class: 'center-text' }, '🏁 ', t('최종 결과', '最終結果'), h('small', { class: 'muted' }, t(` ${f.rounds}문제 누적`, ` ${f.rounds}問の累計`))),
    h('div', { class: 'final-grid' },
      h('section', null,
        section('팀 순위', 'チーム順位'),
        h('ol', { class: 'rank-rows' }, rows(f.teams))),
      h('section', null,
        h('div', { class: 'section' }, h('span', { class: 'section-pill' }, inline('개인 랭킹', '個人ランキング')), h('span', { class: 'chip' }, `👤 ${f.playerCount}`)),
        mvp.length ? h('div', { class: `mvp${animate ? ' reveal-in' : ''}`, style: `animation-delay:${last}s` },
          h('span', { class: 'crown' }, '👑'), h('span', null, 'MVP'),
          h('strong', null, mvp.map((e) => e.name).join(', ')),
          h('span', { class: 'score' }, t(`${mvp[0].score}점`, `${mvp[0].score}点`))) : null,
        f.players.length
          ? h('ol', { class: 'rank-rows compact' }, rows(f.players))
          : h('p', { class: 'muted' }, t('개인 기록이 없어요', '個人の記録はありません')))),
    h('div', { class: 'row actions' }, h('button', { onclick: () => emit('resume') }, t('← 게임 계속하기', '← ゲームを続ける'))),
  );
}

function teamRow(e, wide) {
  const open = ui.open.has(e.id);
  const toggle = () => { open ? ui.open.delete(e.id) : ui.open.add(e.id); render(); };
  return h('li', { class: open ? 'open' : '' },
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
