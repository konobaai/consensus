import { h, bi, t } from './common.js';

const key = new URLSearchParams(location.search).get('key') || '';
const socket = io({ auth: { role: 'host', key, origin: location.origin } });
const listEl = document.getElementById('list');
const aiEl = document.getElementById('ai');
const editorEl = document.getElementById('editor');
const heraldEl = document.getElementById('herald');
let topics = [];
let aiEnabled = null;
let draft = null;
const ai = { theme: '', count: 7, prompt: '', pasted: '', busy: false };

socket.on('fatal', () => document.body.replaceChildren(h('h1', null, t('관리자 키가 올바르지 않아요', '管理者キーが正しくありません'))));
socket.on('state', (s) => {
  topics = s.topics;
  renderList();
  if (aiEnabled !== s.aiEnabled) { aiEnabled = s.aiEnabled; renderAi(); }
});

const call = (ev, arg) => new Promise((res) => socket.emit(ev, arg, res));
const blankBi = () => ({ ko: '', ja: '' });
const newItem = () => ({ name: blankBi(), desc: blankBi(), fact: blankBi(), emoji: '', image: '' });

const copyJson = async (value) => {
  const json = JSON.stringify(value, null, 2);
  try { await navigator.clipboard.writeText(json); alert('JSON을 복사했어요. / JSONをコピーしました。'); } catch { prompt('복사하세요 / コピーしてください', json); }
};

function renderList() {
  listEl.replaceChildren(
    h('div', { class: 'row' }, h('h2', null, t('주제 목록', 'トピック一覧')),
      h('button', { class: 'primary', onclick: () => edit({ type: 'fact', title: blankBi(), situation: blankBi(), criterion: blankBi(), items: [newItem(), newItem(), newItem()], reviewed: false }) },
        t('+ 새 주제', '+ 新規')),
      // every topic as one JSON list; pasting the list back below saves them all
      h('button', { onclick: async () => copyJson(await Promise.all(topics.map((x) => call('topic:get', { id: x.id })))) }, t('전체 JSON 복사', '全JSONコピー'))),
    h('p', { class: 'muted' }, t('위에서부터 순서대로 출제돼요. ⠿를 끌어서 순서를 바꿀 수 있어요. 대기실에서 바꿀 수도 있어요.', '上から順に出題されます。⠿をドラッグして順番を変えられます。待機室でも変更できます。')),
    sortableList(h('ul', { class: 'topic-list' }, topics.map((x, i) => h('li', { class: 'card', 'data-id': x.id },
      h('span', { class: 'drag', title: '끌어서 순서 바꾸기 / ドラッグで並べ替え' }, '⠿'), h('b', { class: 'order' }, `${i + 1}`),
      h('div', { class: 'grow' }, h('strong', null, bi(x.title)),
        h('div', { class: 'muted' }, x.type === 'fact' ? '사실형 / 事実型' : '상황 판단형 / 状況判断型', ` · ${x.count}`,
          x.reviewed ? '' : ' · ⚠ 검토 필요 / 要確認')),
      h('div', { class: 'row' },
        h('button', { onclick: async () => edit(await call('topic:get', { id: x.id })) }, t('편집', '編集')),
        // The whole topic as JSON, to back it up or edit it elsewhere; pasting it back in the box below updates the same topic.
        h('button', { onclick: async () => copyJson(await call('topic:get', { id: x.id })) }, t('JSON 복사', 'JSONコピー')),
        h('button', { class: 'danger', onclick: async () => {
          if (!confirm(`'${x.title.ko}' 삭제할까요? / 削除しますか?`)) return;
          const r = await call('topic:delete', { id: x.id });
          if (!r.ok) alert(r.error);
        } }, t('삭제', '削除'))))))),
  );
}

// Drag a topic by its ⠿ handle to change the order; the server saves it and every page gets the new list.
function sortableList(ul) {
  Sortable.create(ul, {
    handle: '.drag', animation: 150, ghostClass: 'ghost',
    onEnd: async (e) => {
      if (e.oldIndex === e.newIndex) return;
      const r = await call('topic:reorder', { ids: [...ul.children].map((li) => li.dataset.id) });
      if (!r.ok) { alert(r.error); renderList(); }
    },
  });
  return ul;
}

// MVP announcement picture: kept in the server's database (not in git), shown on the big screen at /herald-image.
let heraldVer = Date.now();
function renderHerald() {
  const preview = h('img', { class: 'herald-preview', src: `/herald-image?v=${heraldVer}`, alt: '' });
  preview.addEventListener('error', () => preview.replaceWith(h('p', { class: 'muted' }, t('없음: 기본 캐릭터가 나와요', 'なし:基本キャラクターが表示されます'))));
  const save = async (dataUrl) => {
    const r = await call('herald:set', { dataUrl });
    if (!r.ok) return alert(r.error);
    heraldVer = Date.now();
    renderHerald();
  };
  const input = h('input', { type: 'file', accept: 'image/png,image/webp,image/jpeg', hidden: true, onchange: async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 900 / Math.max(bmp.width, bmp.height)); // the big screen shows it ~450 px tall
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    save(c.toDataURL('image/webp', 0.9)); // browsers that can't write WebP give PNG, which keeps transparency too
  } });
  heraldEl.replaceChildren(h('div', { class: 'card stack' },
    h('h2', null, t('MVP 발표 캐릭터', 'MVP発表キャラクター')),
    h('p', { class: 'muted' }, t('배경이 투명한 PNG가 좋아요. 서버 DB에만 저장되고 GitHub에는 올라가지 않아요.', '背景が透明なPNGがおすすめ。サーバーのDBだけに保存され、GitHubには上がりません。')),
    preview,
    h('div', { class: 'row' },
      h('button', { class: 'primary', onclick: () => input.click() }, t('이미지 올리기', '画像をアップロード')), input,
      h('button', { class: 'danger', onclick: () => confirm('캐릭터 이미지를 지울까요? / 画像を削除しますか?') && save(null) }, t('지우기', '削除')))));
}
renderHerald();

function renderAi() {
  const loadText = async () => {
    const r = await call('topic:parse', { text: ai.pasted });
    if (!r.ok) return alert(r.error);
    if (Array.isArray(r.topic)) return saveAll(r.topic);
    edit({ ...r.topic, reviewed: false });
  };
  // A pasted list (from 'copy all') is saved in one go. Topics that already exist are updated and keep their
  // reviewed mark; new ones start unreviewed, like any pasted topic.
  const saveAll = async (list) => {
    if (!confirm(`${list.length}개 주제를 저장할까요? 같은 id는 덮어써요.\n${list.length}件のトピックを保存しますか?同じidは上書きします。`)) return;
    const known = new Set(topics.map((x) => x.id)), fails = [];
    for (const tp of list) {
      const s = await call('topic:save', { topic: { ...tp, reviewed: known.has(tp?.id) && tp.reviewed === true } });
      if (!s.ok) fails.push(`${tp?.title?.ko ?? '?'}: ${s.error}`);
    }
    alert(fails.length ? `저장 실패 / 保存失敗:\n${fails.join('\n')}` : `${list.length}개 저장했어요. / ${list.length}件保存しました。`);
    if (!fails.length) { ai.pasted = ''; renderAi(); }
  };
  const generate = async () => {
    if (!ai.theme.trim()) return alert('테마를 입력하세요 / テーマを入力してください');
    ai.busy = true; renderAi();
    const r = await call('topic:generate', { theme: ai.theme, count: ai.count });
    ai.busy = false; renderAi();
    if (!r.ok) return alert(r.error);
    edit({ ...r.topic, reviewed: false });
  };
  const copyPrompt = async () => {
    if (!ai.theme.trim()) return alert('테마를 입력하세요 / テーマを入力してください');
    ai.prompt = await call('topic:prompt', { theme: ai.theme, count: ai.count });
    try { await navigator.clipboard.writeText(ai.prompt); alert('복사했어요. claude.ai에 붙여넣으세요.\nコピーしました。claude.aiに貼り付けてください。'); } catch { /* shown below for manual copy */ }
    renderAi();
  };
  aiEl.replaceChildren(h('div', { class: 'card stack' },
    h('h2', null, t('AI로 주제 만들기', 'AIでトピック作成')),
    h('label', null, t('테마 (예: 맥도날드 메뉴 가격순, 후지산 조난)', 'テーマ(例:マクドナルドの価格順、富士山で遭難)')),
    h('input', { value: ai.theme, oninput: (e) => { ai.theme = e.target.value; } }),
    h('label', null, t('항목 수', '項目数')),
    h('select', { onchange: (e) => { ai.count = Number(e.target.value); } },
      [5, 6, 7, 8, 10].map((n) => h('option', { value: n, selected: n === ai.count }, n))),
    aiEnabled
      ? h('button', { class: 'primary', disabled: ai.busy, onclick: generate },
        ai.busy ? t('만드는 중… (1~2분)', '作成中…(1〜2分)') : t('AI로 만들기 (웹 검색으로 수치 확인)', 'AIで作成(Web検索で数値確認)'))
      : h('div', { class: 'stack' },
        h('p', { class: 'muted' }, t('API 키가 없어서 claude.ai 채팅을 이용해요: ① 프롬프트 복사 → ② claude.ai에 붙여넣기 → ③ 답변을 아래에 붙여넣기',
          'APIキーがないのでclaude.aiのチャットを使います:①プロンプトをコピー → ②claude.aiに貼り付け → ③回答を下に貼り付け')),
        h('button', { onclick: copyPrompt }, t('① 프롬프트 복사', '① プロンプトをコピー')),
        ai.prompt ? h('textarea', { readonly: true, class: 'prompt-box', onfocus: (e) => e.target.select() }, ai.prompt) : null),
    h('label', null, t('AI 답변(JSON) 붙여넣기', 'AIの回答(JSON)を貼り付け')),
    h('textarea', { value: ai.pasted, oninput: (e) => { ai.pasted = e.target.value; } }),
    h('button', { onclick: loadText }, t('불러와서 검토하기', '読み込んで確認する')),
  ));
}

function edit(topic) {
  if (!topic) return;
  draft = structuredClone(topic);
  for (const k of ['title', 'situation', 'criterion']) draft[k] ??= blankBi();
  for (const it of draft.items) for (const k of ['name', 'desc', 'fact']) it[k] ??= blankBi();
  renderEditor();
  editorEl.scrollIntoView({ behavior: 'smooth' });
}

// Two inputs (ko / ja) bound straight to obj[key]; no re-render while typing.
function biField(label, obj, key, area = false) {
  const tag = area ? 'textarea' : 'input';
  return h('div', { class: 'field' }, h('label', null, label),
    h('div', { class: 'row' },
      h(tag, { placeholder: '한국어', value: obj[key].ko, oninput: (e) => { obj[key].ko = e.target.value; } }),
      h(tag, { placeholder: '日本語', value: obj[key].ja, oninput: (e) => { obj[key].ja = e.target.value; } })));
}

const filled = (o) => (o && (o.ko.trim() || o.ja.trim()) ? o : undefined);

async function save() {
  const topic = {
    ...draft,
    items: draft.items.map((it) => ({ ...it, desc: filled(it.desc), fact: filled(it.fact) })),
  };
  const r = await call('topic:save', { topic });
  if (!r.ok) return alert(r.error);
  draft = null;
  renderEditor();
}

function renderEditor() {
  if (!draft) return editorEl.replaceChildren();
  const d = draft;
  const move = (i, dir) => { const j = i + dir; if (j < 0 || j >= d.items.length) return; [d.items[i], d.items[j]] = [d.items[j], d.items[i]]; renderEditor(); };
  editorEl.replaceChildren(h('div', { class: 'card stack' },
    h('h2', null, d.id ? t('주제 편집', 'トピック編集') : t('새 주제', '新しいトピック')),
    !d.reviewed ? h('p', { class: 'warn' }, t('AI·붙여넣기로 만든 주제는 수치를 꼭 확인한 뒤 "검토 완료"를 체크하세요.', 'AIや貼り付けで作ったトピックは、数値を必ず確認してから「確認済み」にチェックしてください。')) : null,
    h('div', { class: 'field' }, h('label', null, t('유형', 'タイプ')),
      h('select', { onchange: (e) => { d.type = e.target.value; } },
        h('option', { value: 'fact', selected: d.type === 'fact' }, '사실·데이터형 / 事実・データ型'),
        h('option', { value: 'judgment', selected: d.type === 'judgment' }, '상황 판단형 / 状況判断型'))),
    biField(t('제목', 'タイトル'), d, 'title'),
    biField(t('상황·문제 설명', '状況・問題の説明'), d, 'situation', true),
    biField(t('순서 기준 (예: 가격이 높은 순)', '並べる基準(例:価格が高い順)'), d, 'criterion'),

    h('h3', null, t('항목 — 정답 순서대로 (1위부터)', '項目 — 正解の順に(1位から)')),
    h('p', { class: 'muted' }, t('참가자에게는 무작위 순서로 보여요. "힌트"에 정답을 알 수 있는 수치는 넣지 마세요.', '参加者にはランダムな順で表示されます。「ヒント」に答えがわかる数値は入れないでください。')),
    h('ol', { class: 'edit-items' }, d.items.map((it, i) => h('li', { class: 'card stack' },
      h('div', { class: 'row item-head' },
        h('strong', null, `${i + 1}`),
        h('input', { class: 'emoji-in', placeholder: '🙂', value: it.emoji, oninput: (e) => { it.emoji = e.target.value; } }),
        h('button', { onclick: () => move(i, -1) }, '↑'), h('button', { onclick: () => move(i, 1) }, '↓'),
        h('button', { class: 'danger', onclick: () => { d.items.splice(i, 1); renderEditor(); } }, '✕')),
      biField(t('이름', '名前'), it, 'name'),
      biField(t('정답 근거·수치 (발표 때 보임)', '正解の根拠・数値(発表時に表示)'), it, 'fact'),
      h('div', { class: 'field' }, h('label', null, t('사진 URL (선택 · 업로드는 추후 지원)', '写真URL(任意・アップロードは今後対応)')),
        h('input', { placeholder: 'https://…', value: it.image, oninput: (e) => { it.image = e.target.value.trim(); } }))))),
    h('button', { onclick: () => { d.items.push(newItem()); renderEditor(); } }, t('+ 항목 추가', '+ 項目を追加')),

    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.reviewed, onchange: (e) => { d.reviewed = e.target.checked; } }),
      t('검토 완료 (수치를 확인했어요)', '確認済み(数値を確認しました)')),
    h('div', { class: 'row' },
      h('button', { onclick: () => { draft = null; renderEditor(); } }, t('취소', 'キャンセル')),
      h('button', { class: 'primary', onclick: save }, t('저장', '保存'))),
  ));
}
