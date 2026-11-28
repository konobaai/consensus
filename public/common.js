// Shared browser helpers. Everything is built with DOM nodes (never innerHTML) so team names
// and topic text can't inject markup.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

// Korean on top, Japanese below.
// lang tags make each line use its own font (Japanese kanji shapes differ from Korean hanja).
export const bi = (o) => (o ? h('span', { class: 'bi' }, h('span', { class: 'ko', lang: 'ko' }, o.ko), h('span', { class: 'ja', lang: 'ja' }, o.ja)) : null);
export const t = (ko, ja) => bi({ ko, ja });

// Server clock offset, so every screen counts down to the same moment.
let offset = 0;
export const syncClock = (serverNow) => { offset = serverNow - Date.now(); };
const fmt = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const timer = (endsAt) => h('span', { class: 'timer', 'data-ends': endsAt }, fmt(endsAt - Date.now() - offset));
setInterval(() => {
  for (const el of document.querySelectorAll('[data-ends]')) {
    const left = Number(el.dataset.ends) - Date.now() - offset;
    el.textContent = fmt(left);
    el.classList.toggle('urgent', left < 30000);
  }
}, 250);

export function itemCard(item, extra) {
  return h('li', { class: 'item', 'data-id': item.id },
    item.image ? h('img', { class: 'thumb', src: item.image, alt: '' }) : item.emoji ? h('span', { class: 'emoji' }, item.emoji) : null,
    h('div', { class: 'item-text' }, bi(item.name)),
    extra,
  );
}

const PHASES = {
  lobby: ['대기실', '待機室'],
  individual: ['개인 생각 시간', '個人で考える時間'],
  team: ['팀 토론 시간', 'チームで話し合う時間'],
  submitted: ['제출 완료', '提出完了'],
  reveal: ['정답 발표', '正解発表'],
  ranking: ['랭킹', 'ランキング'],
  standings: ['누적 순위', '累計順位'],
  final: ['최종 결과', '最終結果'],
};
export const phaseLabel = (phase) => h('span', { class: 'chip' }, t(...PHASES[phase]));
