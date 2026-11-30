import { h, bi, t, syncClock, timer, itemCard, phaseLabel, inline, section, bars, pair, flip, confetti } from './common.js';
import { gearButton } from './settings.js';

const urlSession = new URLSearchParams(location.search).get('s');
// Not crypto.randomUUID: that needs https, and local testing runs on plain http.
const pid = localStorage.getItem('pid') || `p${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
localStorage.setItem('pid', pid);

const socket = io({ auth: { role: 'player', playerId: pid } });
const app = document.getElementById('app');
const ui = { joining: null, creating: false, open: new Set(), form: {}, party: new Set() };
let state = null;
let pending = null;
let dragging = false;

// Re-rendering while someone drags or types would cancel the drag or close the keyboard,
// so hold new state until they finish.
const busy = () => dragging || ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
socket.on('state', (s) => {
  syncClock(s.serverNow);
  state = s;
  if (busy()) pending = true; else render();
});
// Team time: a teammate's drag arrives as just the new team order (much lighter for the server than a full screen).
socket.on('teamOrder', ({ no, order }) => {
  if (state?.phase !== 'team' || state.round?.no !== no) return;
  state.round.teamOrder = order;
  if (busy()) pending = true; else render();
});
document.addEventListener('focusout', () => setTimeout(flush, 300)); // after a tapped button's click lands
function flush() { if (pending && !busy()) { pending = null; render(); } }

socket.on('connect', () => document.body.classList.remove('offline'));
socket.on('disconnect', () => document.body.classList.add('offline'));

const emit = (ev, arg) => new Promise((res) => socket.emit(ev, arg, (r) => {
  if (!r?.ok) alert(flip(r?.error || 'error'));
  else document.activeElement?.blur?.(); // a form sent with Enter keeps focus, which would hold back the next screen
  res(r?.ok);
}));

const input = (key, props) => h('input', {
  ...props, value: ui.form[key] ?? props.value ?? '',
  oninput: (e) => { ui.form[key] = e.target.value; },
});

const details = (key, summary, ...body) => {
  const d = h('details', { open: ui.open.has(key) }, h('summary', null, summary), ...body);
  d.addEventListener('toggle', () => (d.open ? ui.open.add(key) : ui.open.delete(key)));
  return d;
};

// Music and sound effects play only on the big screen, so the phone's gear holds language and nickname.
document.body.append(gearButton({
  nickname: {
    get: () => state?.me?.name,
    set: async (name) => { const ok = await emit('setName', { name }); if (ok) localStorage.setItem('name', name); return ok; },
  },
}));

function render() {
  const s = state;
  if (s.final) celebrate(s.final); else ui.party.clear();
  let screen;
  if (urlSession && s.sessionId !== urlSession) screen = ended();
  else if (!s.me) screen = nameScreen();
  else if (s.final) screen = finalScreen();
  else if (!s.team) screen = home();
  else if (s.phase === 'lobby') screen = teamLobby();
  else if (s.phase === 'individual' || s.phase === 'team') screen = arrange();
  else if (s.result) screen = result();
  else screen = waiting();
  app.replaceChildren(screen);
}

const bar = (name, phase) => h('header', { class: 'bar' }, h('strong', null, name), phase);

function ended() {
  return h('main', { class: 'center hero' },
    h('div', { class: 'logo-wrap' }, h('img', { class: 'logo', src: '/brand/logo-primary.svg', alt: 'Consensus' })),
    h('div', { class: 'panel' },
      h('h2', null, t('세션이 종료되었습니다', 'セッションは終了しました')),
      h('p', null, t('화면의 새 QR 코드를 스캔해 주세요.', '画面の新しいQRコードを読み取ってください。'))),
  );
}

function nameScreen() {
  const submit = async (e) => {
    e.preventDefault();
    const name = ui.form.name ?? localStorage.getItem('name') ?? '';
    if (await emit('setName', { name })) localStorage.setItem('name', name.trim());
  };
  return h('main', { class: 'center hero' },
    h('div', { class: 'logo-wrap' },
      h('img', { class: 'burst', src: '/brand/burst.svg', alt: '' }),
      h('img', { class: 'logo', src: '/brand/logo-primary.svg', alt: 'Consensus' })),
    h('p', { class: 'tagline-en' }, 'THINK. TALK. ALIGN.'),
    h('p', { class: 'subtitle' }, inline('순위 합의 게임', '順位合意ゲーム')),
    h('span', { class: 'tag' }, "LET'S AGREE!"),
    h('form', { onsubmit: submit, class: 'panel stack' },
      h('label', null, inline('닉네임', 'ニックネーム')),
      input('name', { maxlength: 16, required: true, autocomplete: 'nickname', value: localStorage.getItem('name') || '' }),
      h('button', { class: 'primary' }, t('시작하기', 'はじめる')),
    ),
  );
}

function home() {
  const s = state;
  if (ui.joining && !s.teams.some((x) => x.id === ui.joining.id)) ui.joining = null;
  const join = async (e) => {
    e.preventDefault();
    if (await emit('joinTeam', { teamId: ui.joining.id, pin: ui.form.pin || '' })) { ui.joining = null; ui.form.pin = ''; }
  };
  const create = async (e) => {
    e.preventDefault();
    if (await emit('createTeam', { name: ui.form.teamName || '', pin: ui.form.newPin || '' })) {
      ui.creating = false; ui.form.teamName = ''; ui.form.newPin = '';
    }
  };
  const pinInput = (key) => input(key, { inputmode: 'numeric', pattern: '\\d{4}', maxlength: 4, required: true, autocomplete: 'off', placeholder: '0000' });

  return h('main', null,
    bar(s.me.name, phaseLabel(s.phase)),
    section('팀 선택', 'チームを選ぶ'),
    s.teams.length
      ? h('ul', { class: 'team-list' }, s.teams.map((team) => h('li', null,
        h('button', { class: 'team-btn', onclick: () => { ui.joining = team; ui.form.pin = ''; render(); } },
          h('span', { class: 'team-name' }, team.name), h('span', { class: 'chip' }, `👤 ${team.members}`)))))
      : h('p', { class: 'muted' }, t('아직 팀이 없어요. 대표자가 팀을 만들어 주세요.', 'まだチームがありません。代表者がチームを作ってください。')),

    s.phase !== 'lobby'
      ? h('p', { class: 'muted' }, t('게임 진행 중에는 새 팀을 만들 수 없어요.', 'ゲーム中は新しいチームを作れません。'))
      : ui.creating
        ? h('form', { class: 'card stack', onsubmit: create, style: 'margin-top:1em' },
          h('h3', null, t('팀 만들기 (대표자)', 'チームを作る(代表者)')),
          h('label', null, inline('팀 이름', 'チーム名')), input('teamName', { maxlength: 20, required: true }),
          h('label', null, inline('비밀번호 숫자 4자리', 'パスワード数字4桁')), pinInput('newPin'),
          h('div', { class: 'row' },
            h('button', { type: 'button', onclick: () => { ui.creating = false; render(); } }, t('취소', 'キャンセル')),
            h('button', { class: 'primary' }, t('만들기', '作成'))))
        : h('button', { class: 'ghost-btn', onclick: () => { ui.creating = true; render(); } }, t('+ 새 팀 만들기 (대표자)', '+ 新しいチームを作る(代表者)')),
    section('게임 방법', '遊び方'),
    howTo(),

    ui.joining && h('div', { class: 'modal' }, h('form', { class: 'card stack', onsubmit: join },
      h('h3', null, t(`'${ui.joining.name}' 팀이 맞습니까?`, `「${ui.joining.name}」チームで合っていますか?`)),
      h('label', null, inline('팀 비밀번호', 'チームのパスワード')), pinInput('pin'),
      h('div', { class: 'row' },
        h('button', { type: 'button', onclick: () => { ui.joining = null; render(); } }, t('아니요', 'いいえ')),
        h('button', { class: 'primary' }, t('네, 들어가기', 'はい、参加する'))))),
  );
}

// THINK → TALK → ALIGN: the game in three chips (the kit's tagline doubles as the rules).
const howTo = () => h('section', { class: 'card how' },
  h('ol', null,
    h('li', null, h('span', { class: 'chip cyan' }, 'THINK'), t('혼자 답안 만들기', 'ひとりで回答')),
    h('li', null, h('span', { class: 'chip pink' }, 'TALK'), t('팀 최종 답안 정하기', 'チームで最終回答')),
    h('li', null, h('span', { class: 'chip yellow' }, 'ALIGN'), t('정답과 비교', '正解と比べる'))));

function teamLobby() {
  const { team } = state;
  return h('main', null,
    bar(state.me.name, phaseLabel('lobby')),
    h('section', { class: 'panel center-text', style: 'margin-top:0.8em' },
      h('span', { class: 'chip solid' }, 'TEAM'),
      h('h1', { class: 'team-title' }, team.name),
      bars(),
      h('ul', { class: 'members' }, team.members.map((m) => h('li', null, m.leader ? '👑 ' : '👤 ', m.name))),
      team.isLeader
        ? h('button', { class: team.ready ? 'ready-on' : 'primary', onclick: () => emit('ready', { ready: !team.ready }) },
          team.ready ? t('✓ 준비 완료 · 취소', '✓ 準備完了・取り消し') : t('모두 모이면 준비 완료', '全員そろったら準備完了'))
        : h('p', { class: team.ready ? 'ok' : 'muted' }, team.ready ? t('✓ 준비 완료', '✓ 準備完了') : t('대표자가 준비 완료를 누르길 기다리는 중', '代表者の準備完了を待っています'))),
    h('p', { class: 'muted center-text' }, t('사회자가 시작하면 문제가 나와요.', '司会者がスタートすると問題が表示されます。')),
    howTo(),
    h('button', {
      class: 'danger leave',
      onclick: () => confirm(team.isLeader && team.members.length > 1
        ? pair('팀을 나갈까요? 다음 팀원이 대표자가 돼요.', 'チームを抜けますか?次のメンバーが代表者になります。')
        : pair('팀을 나갈까요?', 'チームを抜けますか?')) && emit('leaveTeam'),
    }, t('팀 나가기', 'チームを抜ける')),
  );
}

function topicHeader(topic) {
  // Folded by default so the list fits the screen; tap to read the scenario.
  const sit = h('details', { class: 'situation', open: ui.open.has('sit') },
    h('summary', null, inline('상황 설명', '状況説明')), h('p', null, bi(topic.situation)));
  sit.addEventListener('toggle', () => (sit.open ? ui.open.add('sit') : ui.open.delete('sit')));
  return h('section', { class: 'topic' },
    h('h2', null, bi(topic.title)),
    h('p', { class: 'criterion' }, '📏 ', bi(topic.criterion)),
    sit,
  );
}

function orderList(order, topic, cls = 'plain', hot) {
  const byId = Object.fromEntries(topic.items.map((i) => [i.id, i]));
  return h('ol', { class: `rank-list ${cls}` }, order.map((id) => itemCard(byId[id], hot?.has(id) && h('span', { class: 'hot-badge' }, '🔥'))));
}

// Items the team's individual answers disagreed on most, with who put them where.
function hotBox(hot, byId) {
  if (!hot.length) return h('p', { class: 'hint' }, t('팀원 의견이 거의 같아요 👍', 'みんなの意見はほぼ同じ 👍'));
  const box = h('details', { class: 'hot-box', open: !ui.open.has('hot-closed') },
    h('summary', null, '🔥 ', inline('의견이 갈린 항목', '意見が分かれた項目')),
    h('ul', null, hot.map((d) => h('li', null,
      h('span', { class: 'hot-name' }, byId[d.id].emoji ? `${byId[d.id].emoji} ` : '', bi(byId[d.id].name)),
      h('span', { class: 'hot-ranks' }, d.ranks.map((r) => h('span', { class: 'chip' }, r.name, h('b', null, r.rank))))))));
  box.addEventListener('toggle', () => (box.open ? ui.open.delete('hot-closed') : ui.open.add('hot-closed')));
  return box;
}

function sortable(order, topic, hot) {
  const ol = orderList(order, topic, 'sortable', hot);
  Sortable.create(ol, {
    animation: 150,
    forceFallback: true, // pointer-driven drag instead of native HTML5 DnD, which is flaky on iOS Safari
    fallbackTolerance: 3,
    delay: 150,
    delayOnTouchOnly: true,
    ghostClass: 'ghost',
    onStart: () => { dragging = state.phase; },
    onEnd: (e) => {
      const phase = dragging; // phase when the drag began, so a drop after time-up can't land in the next phase
      dragging = false;
      if (e.oldIndex !== e.newIndex) {
        socket.emit('move', { itemId: e.item.dataset.id, to: e.newIndex, phase }, (r) => { if (!r?.ok) render(); });
      }
      flush();
    },
  });
  return ol;
}

function arrange() {
  const { round, phase } = state;
  const isTeam = phase === 'team';
  const byId = Object.fromEntries(round.topic.items.map((i) => [i.id, i]));
  // The ranking card from the reference: YOUR RANK (THINK) alone, TEAM RANK (TALK) together.
  return h('main', null,
    h('header', { class: 'bar sticky' }, phaseLabel(phase), timer(round.endsAt)),
    topicHeader(round.topic),
    isTeam && round.disputed && hotBox(round.disputed, byId),
    h('section', { class: 'card rank-card' },
      h('div', { class: 'card-head' },
        h('h3', null, isTeam ? inline('최종 답안', '最終回答') : inline('내 답안', '自分の回答')),
        isTeam ? h('span', { class: 'chip pink' }, 'TALK') : h('span', { class: 'chip cyan' }, 'THINK')),
      isTeam ? bars() : null,
      h('p', { class: 'hint' }, isTeam
        ? inline('실시간 공유', 'リアルタイム共有')
        : inline('길게 눌러 이동', '長押しで移動')),
      isTeam
        ? (round.teamOrder && sortable(round.teamOrder, round.topic, new Set(round.disputed?.map((d) => d.id))))
        : (round.myOrder ? sortable(round.myOrder, round.topic) : noAnswer())),
    isTeam && round.aggregate && details('agg', inline('팀원 평균 답안', 'メンバー平均の回答'),
      h('ol', { class: 'rank-list plain' }, round.aggregate.map((a) => itemCard(byId[a.id], h('span', { class: 'avg' }, a.avg == null ? '-' : `${a.avg.toFixed(1)}`))))),
    isTeam && details('mine', inline('내 답안 확인', '自分の答えを確認'), round.myOrder ? orderList(round.myOrder, round.topic) : noAnswer()),
  );
}

const noAnswer = () => h('p', { class: 'muted' }, t('이번 문제의 개인 답안이 없어요.', '今回の個人の答えはありません。'));

function waiting() {
  const { round, team } = state;
  return h('main', null,
    bar(team.name, phaseLabel(state.phase)),
    h('section', { class: 'panel center big-msg' },
      h('span', { class: 'chip yellow' }, 'ALIGN'),
      h('div', { class: 'big-emoji' }, '📮'),
      h('h1', null, t('제출 완료!', '提出完了!')),
      h('p', null, t('사회자의 발표를 기다려 주세요.', '司会者の発表をお待ちください。'))),
    round?.teamOrder && details('final', inline('우리 팀 최종 답안', 'チームの最終回答'), orderList(round.teamOrder, round.topic)),
    round && details('mine', inline('내 답안 확인', '自分の答えを確認'), round.myOrder ? orderList(round.myOrder, round.topic) : noAnswer()),
  );
}

function result() {
  const r = state.result;
  return h('main', null,
    bar(state.team.name, phaseLabel(state.phase)),
    h('section', { class: 'panel center big-msg' },
      h('span', { class: 'chip solid' }, inline('이번 문제', '今回')),
      h('div', { class: 'big-emoji' }, r.rank === 1 ? '🏆' : r.rank <= 3 ? '🎉' : '👏'),
      h('div', { class: 'rank-big' }, `${r.rank}`, h('small', null, ` / ${r.teamCount}`)),
      t(`${r.rank}위 · ${r.score}점`, `${r.rank}位 · ${r.score}点`),
      h('p', { class: 'muted' }, t('100점 만점', '100点満点'))),
    r.rounds > 1 && r.total != null && h('div', { class: 'card center-text', style: 'margin-top:0.8em' },
      t(`누적 ${r.totalRank}위 · ${r.total}점 (${r.rounds}문제)`, `累計 ${r.totalRank}位 · ${r.total}点(${r.rounds}問)`)),
  );
}

// The winners' phones join the big screen's confetti: the 1st-place team once the podium shows them,
// the MVP once the scroll names them (ties: every tied phone).
function celebrate(f) {
  for (const k of [f.wait !== 'teams' && f.teamRank === 1 && 'team', !f.wait && f.myRank === 1 && 'mvp']) {
    if (!k || ui.party.has(k)) continue;
    ui.party.add(k);
    const box = confetti(document.body); // outside #app, so re-renders don't wipe it
    setTimeout(() => box.remove(), 6000);
  }
}

function finalScreen() {
  const f = state.final;
  const head = bar(state.team?.name ?? state.me.name, phaseLabel('final'));
  if (f.wait === 'teams') { // the big screen is still revealing the podium
    return h('main', null, head,
      h('section', { class: 'panel center big-msg' },
        h('span', { class: 'tag' }, 'COMING UP!'),
        h('div', { class: 'big-emoji' }, '🥁'),
        t('결과 발표 중!', '結果発表中!'),
        h('p', { class: 'muted' }, t('큰 화면을 봐 주세요', '大きな画面を見てください'))));
  }
  return h('main', null, head,
    h('section', { class: 'panel center big-msg' },
      h('span', { class: 'tag' }, f.myRank === 1 ? 'MVP!' : 'GOOD GAME!'),
      h('div', { class: 'big-emoji' }, f.myRank === 1 ? '👑' : '🏁'),
      f.teamRank && [
        h('div', { class: 'rank-big' }, `${f.teamRank}`, h('small', null, ` / ${f.teamCount}`)),
        t(`팀 최종 ${f.teamRank}위 · ${f.teamScore}점 (${f.rounds}문제)`, `チーム最終 ${f.teamRank}位 · ${f.teamScore}点(${f.rounds}問)`),
      ]),
    h('div', { class: 'card center-text', style: 'margin-top:0.8em' },
      f.wait === 'mvp' // individual ranks would give the MVP away before the big screen names them
        ? t('👑 MVP 발표를 기다려 주세요', '👑 MVP発表をお待ちください')
        : f.myRank
          ? t(`개인 ${f.myRank}위 / ${f.playerCount}명 · ${f.myScore}점`, `個人 ${f.myRank}位 / ${f.playerCount}人 · ${f.myScore}点`)
          : t('개인 기록이 없어요', '個人の記録はありません'),
      f.myRank === 1 && h('div', { class: 'mvp-badge' }, t('👑 당신이 MVP!', '👑 あなたがMVP!'))),
    f.mvp?.length > 0 && h('p', { class: 'muted center-text' }, `MVP: ${f.mvp.join(', ')}`),
  );
}
