import { h, bi, t, syncClock, timer, itemCard, phaseLabel } from './common.js';

const urlSession = new URLSearchParams(location.search).get('s');
// Not crypto.randomUUID: that needs https, and local testing runs on plain http.
const pid = localStorage.getItem('pid') || `p${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
localStorage.setItem('pid', pid);

const socket = io({ auth: { role: 'player', playerId: pid } });
const app = document.getElementById('app');
const ui = { joining: null, creating: false, open: new Set(), form: {} };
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
document.addEventListener('focusout', () => setTimeout(flush, 300)); // after a tapped button's click lands
function flush() { if (pending && !busy()) { pending = null; render(); } }

socket.on('connect', () => document.body.classList.remove('offline'));
socket.on('disconnect', () => document.body.classList.add('offline'));

const emit = (ev, arg) => new Promise((res) => socket.emit(ev, arg, (r) => {
  if (!r?.ok) alert(r?.error || 'error');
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

function render() {
  const s = state;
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

function ended() {
  return h('main', { class: 'center' },
    h('h1', null, t('세션이 종료되었습니다', 'セッションは終了しました')),
    h('p', null, t('화면의 새 QR 코드를 스캔해 주세요.', '画面の新しいQRコードを読み取ってください。')),
  );
}

function nameScreen() {
  const submit = async (e) => {
    e.preventDefault();
    const name = ui.form.name ?? localStorage.getItem('name') ?? '';
    if (await emit('setName', { name })) localStorage.setItem('name', name.trim());
  };
  return h('main', { class: 'center' },
    h('h1', { class: 'logo' }, 'Consensus'),
    h('p', null, t('순위 합의 게임', '順位合意ゲーム')),
    h('form', { onsubmit: submit, class: 'stack' },
      h('label', null, t('닉네임', 'ニックネーム')),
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
    h('header', { class: 'bar' }, h('strong', null, s.me.name), phaseLabel(s.phase)),
    h('h2', null, t('팀 선택', 'チームを選ぶ')),
    s.teams.length
      ? h('ul', { class: 'team-list' }, s.teams.map((team) => h('li', null,
        h('button', { class: 'team-btn', onclick: () => { ui.joining = team; ui.form.pin = ''; render(); } },
          h('span', { class: 'team-name' }, team.name), h('span', { class: 'muted' }, `👤 ${team.members}`)))))
      : h('p', { class: 'muted' }, t('아직 팀이 없어요. 대표자가 팀을 만들어 주세요.', 'まだチームがありません。代表者がチームを作ってください。')),

    s.phase !== 'lobby'
      ? h('p', { class: 'muted' }, t('게임 진행 중에는 새 팀을 만들 수 없어요.', 'ゲーム中は新しいチームを作れません。'))
      : ui.creating
        ? h('form', { class: 'card stack', onsubmit: create },
          h('h3', null, t('팀 만들기 (대표자)', 'チームを作る(代表者)')),
          h('label', null, t('팀 이름', 'チーム名')), input('teamName', { maxlength: 20, required: true }),
          h('label', null, t('팀 비밀번호 (숫자 4자리)', 'チームのパスワード(数字4桁)')), pinInput('newPin'),
          h('div', { class: 'row' },
            h('button', { type: 'button', onclick: () => { ui.creating = false; render(); } }, t('취소', 'キャンセル')),
            h('button', { class: 'primary' }, t('만들기', '作成'))))
        : h('button', { class: 'ghost-btn', onclick: () => { ui.creating = true; render(); } }, t('+ 새 팀 만들기 (대표자)', '+ 新しいチームを作る(代表者)')),

    ui.joining && h('div', { class: 'modal' }, h('form', { class: 'card stack', onsubmit: join },
      h('h3', null, t(`'${ui.joining.name}' 팀이 맞습니까?`, `「${ui.joining.name}」チームで合っていますか?`)),
      h('label', null, t('팀 비밀번호', 'チームのパスワード')), pinInput('pin'),
      h('div', { class: 'row' },
        h('button', { type: 'button', onclick: () => { ui.joining = null; render(); } }, t('아니요', 'いいえ')),
        h('button', { class: 'primary' }, t('네, 들어가기', 'はい、参加する'))))),
  );
}

function teamLobby() {
  const { team } = state;
  return h('main', null,
    h('header', { class: 'bar' }, h('strong', null, state.me.name), phaseLabel('lobby')),
    h('h1', { class: 'team-title' }, team.name),
    h('ul', { class: 'members' }, team.members.map((m) => h('li', null, m.leader ? '👑 ' : '👤 ', m.name))),
    team.isLeader
      ? h('button', { class: team.ready ? 'ready-on' : 'primary', onclick: () => emit('ready', { ready: !team.ready }) },
        team.ready ? t('✓ 준비 완료 (누르면 취소)', '✓ 準備完了(押すと取り消し)') : t('팀원이 다 모였으면 눌러 주세요: 준비 완료', '全員そろったら押してください:準備完了'))
      : h('p', { class: team.ready ? 'ok' : 'muted' }, team.ready ? t('✓ 준비 완료', '✓ 準備完了') : t('대표자가 준비 완료를 누르길 기다리는 중', '代表者の準備完了を待っています')),
    h('p', { class: 'muted center-text' }, t('사회자가 시작하면 문제가 나와요.', '司会者がスタートすると問題が表示されます。')),
  );
}

function topicHeader(topic) {
  // Long scenarios push the list off screen, so the situation can be folded away (open by default).
  const sit = h('details', { class: 'situation', open: !ui.open.has('sit-closed') },
    h('summary', null, t('상황 설명', '状況説明')), h('p', null, bi(topic.situation)));
  sit.addEventListener('toggle', () => (sit.open ? ui.open.delete('sit-closed') : ui.open.add('sit-closed')));
  return h('section', { class: 'topic' },
    h('h2', null, bi(topic.title)),
    sit,
    h('p', { class: 'criterion' }, '📏 ', bi(topic.criterion)),
  );
}

function orderList(order, topic, cls = 'plain', hot) {
  const byId = Object.fromEntries(topic.items.map((i) => [i.id, i]));
  return h('ol', { class: `rank-list ${cls}` }, order.map((id) => itemCard(byId[id], hot?.has(id) && h('span', { class: 'hot-badge' }, '🔥'))));
}

// Items the team's individual answers disagreed on most, with who put them where.
function hotBox(hot, byId) {
  if (!hot.length) return h('p', { class: 'hint' }, t('팀원들의 개인 순위가 거의 같아요! 👍', 'メンバーの個人順位はほぼ同じです!👍'));
  const box = h('details', { class: 'hot-box', open: !ui.open.has('hot-closed') },
    h('summary', null, '🔥 ', t('의견이 가장 갈린 항목', '意見が最も分かれた項目')),
    h('p', { class: 'muted' }, t('팀원별 개인 순위예요. 여기부터 이야기해 보세요!', 'メンバー別の個人順位です。ここから話してみましょう!')),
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
  return h('main', null,
    h('header', { class: 'bar sticky' }, phaseLabel(phase), timer(round.endsAt)),
    topicHeader(round.topic),
    h('p', { class: 'hint' }, isTeam
      ? t('팀원 개인 순위의 평균으로 만든 통합 순위에서 시작해요. 함께 상의해서 바꿔 보세요. 한 명이 바꾸면 모두에게 반영돼요.',
        '個人順位の平均から作った統合順位からスタート。話し合って並べ替えましょう。誰かが動かすと全員の画面に反映されます。')
      : t('혼자 생각해서 순서를 정해요. 시간이 끝나면 수정할 수 없어요. (길게 눌러 드래그)',
        'ひとりで考えて順番を決めます。時間が終わると変更できません。(長押しでドラッグ)')),
    isTeam && round.disputed && hotBox(round.disputed, byId),
    isTeam
      ? (round.teamOrder && sortable(round.teamOrder, round.topic, new Set(round.disputed?.map((d) => d.id))))
      : (round.myOrder ? sortable(round.myOrder, round.topic) : noAnswer()),
    isTeam && round.aggregate && details('agg', t('통합 랭킹 (평균 순위)', '統合ランキング(平均順位)'),
      h('ol', { class: 'rank-list plain' }, round.aggregate.map((a) => itemCard(byId[a.id], h('span', { class: 'avg' }, a.avg == null ? '-' : `${a.avg.toFixed(1)}`))))),
    isTeam && details('mine', t('내 답안 확인', '自分の答えを確認'), round.myOrder ? orderList(round.myOrder, round.topic) : noAnswer()),
  );
}

const noAnswer = () => h('p', { class: 'muted' }, t('이번 문제의 개인 답안이 없어요.', '今回の個人の答えはありません。'));

function waiting() {
  const { round, team } = state;
  return h('main', null,
    h('header', { class: 'bar' }, h('strong', null, team.name), phaseLabel(state.phase)),
    h('div', { class: 'center big-msg' },
      h('div', { class: 'big-emoji' }, '📮'),
      h('h1', null, t('제출 완료!', '提出完了!')),
      h('p', null, t('사회자의 발표를 기다려 주세요.', '司会者の発表をお待ちください。'))),
    round?.teamOrder && details('final', t('우리 팀 최종 답안', 'チームの最終回答'), orderList(round.teamOrder, round.topic)),
    round && details('mine', t('내 답안 확인', '自分の答えを確認'), round.myOrder ? orderList(round.myOrder, round.topic) : noAnswer()),
  );
}

function result() {
  const r = state.result;
  return h('main', null,
    h('header', { class: 'bar' }, h('strong', null, state.team.name), phaseLabel(state.phase)),
    h('div', { class: 'center big-msg' },
      h('div', { class: 'big-emoji' }, r.rank === 1 ? '🏆' : r.rank <= 3 ? '🎉' : '👏'),
      h('div', { class: 'rank-big' }, `${r.rank}`, h('small', null, ` / ${r.teamCount}`)),
      t(`이번 문제 ${r.rank}위 · ${r.score}점`, `今回 ${r.rank}位 · ${r.score}点`),
      h('p', { class: 'muted' }, t('점수가 낮을수록 정답에 가까워요', '点数が低いほど正解に近い'))),
    r.rounds > 1 && r.total != null && h('div', { class: 'card center-text' },
      t(`누적 ${r.totalRank}위 · ${r.total}점 (${r.rounds}문제)`, `累計 ${r.totalRank}位 · ${r.total}点(${r.rounds}問)`)),
  );
}

function finalScreen() {
  const f = state.final;
  return h('main', null,
    h('header', { class: 'bar' }, h('strong', null, state.team?.name ?? state.me.name), phaseLabel('final')),
    h('div', { class: 'center big-msg' },
      h('div', { class: 'big-emoji' }, f.myRank === 1 ? '👑' : '🏁'),
      f.teamRank && [
        h('div', { class: 'rank-big' }, `${f.teamRank}`, h('small', null, ` / ${f.teamCount}`)),
        t(`팀 최종 ${f.teamRank}위 · ${f.teamScore}점 (${f.rounds}문제)`, `チーム最終 ${f.teamRank}位 · ${f.teamScore}点(${f.rounds}問)`),
      ]),
    h('div', { class: 'card center-text' },
      f.myRank
        ? t(`개인 ${f.myRank}위 / ${f.playerCount}명 · ${f.myScore}점`, `個人 ${f.myRank}位 / ${f.playerCount}人 · ${f.myScore}点`)
        : t('개인 기록이 없어요', '個人の記録はありません'),
      f.myRank === 1 && h('div', { class: 'mvp-badge' }, t('👑 당신이 MVP!', '👑 あなたがMVP!'))),
    f.mvp.length > 0 && h('p', { class: 'muted center-text' }, `MVP: ${f.mvp.join(', ')}`),
  );
}
