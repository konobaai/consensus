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

// Main language, chosen per device in the settings popup: Korean big with Japanese small (default) or the reverse.
// Only the data-main attribute changes; style.css reorders and resizes the pairs, so nothing re-renders.
export const mainLang = () => (document.documentElement.dataset.main === 'ja' ? 'ja' : 'ko');
export function setMainLang(lang) { localStorage.setItem('main', lang); document.documentElement.dataset.main = lang; }
document.documentElement.dataset.main = localStorage.getItem('main') === 'ja' ? 'ja' : 'ko';
// "Show both" (settings): off leaves only the main language on screen. Also a data attribute style.css reads.
export const showBoth = () => document.documentElement.dataset.both !== 'off';
export function setShowBoth(on) { localStorage.setItem('both', on ? 'on' : 'off'); document.documentElement.dataset.both = on ? 'on' : 'off'; }
document.documentElement.dataset.both = localStorage.getItem('both') === 'off' ? 'off' : 'on';
// Plain-text pair for confirm(), alert() and <option>, main language first (or alone).
export const pair = (ko, ja, sep = '\n') => {
  const [a, b] = mainLang() === 'ja' ? [ja, ko] : [ko, ja];
  return showBoth() ? `${a}${sep}${b}` : a;
};
// Server messages arrive as "한국어 / 日本語".
export const flip = (msg) => (msg.includes(' / ') ? pair(...msg.split(' / '), ' / ') : msg);

// Main language on top, the other below (smaller).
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
export const remaining = (endsAt) => endsAt - Date.now() - offset; // ms left on the server's clock
export const timer = (endsAt) => h('span', { class: 'timer', 'data-ends': endsAt }, fmt(remaining(endsAt)));
setInterval(() => {
  for (const el of document.querySelectorAll('[data-ends]')) {
    const left = remaining(Number(el.dataset.ends));
    el.textContent = fmt(left);
    el.classList.toggle('urgent', left < 30000);
  }
}, 250);

// Rank row: the list's counter draws the number on the left, the lavender body holds the item.
export function itemCard(item, extra) {
  return h('li', { class: 'item', 'data-id': item.id },
    h('div', { class: 'item-body' },
      item.image ? h('img', { class: 'thumb', src: item.image, alt: '' }) : item.emoji ? h('span', { class: 'emoji' }, item.emoji) : null,
      h('div', { class: 'item-text' }, bi(item.name)),
      extra));
}

// One-line "KO · JA" text for chips and section labels ("JA · KO" when Japanese is the main language).
export const inline = (ko, ja) => h('span', { class: 'pair' }, h('span', { lang: 'ko' }, ko), h('span', null, ' · '), h('span', { lang: 'ja' }, ja));
// Reference-style section heading: purple pill followed by a thin rule.
export const section = (ko, ja) => h('div', { class: 'section' }, h('span', { class: 'section-pill' }, inline(ko, ja)));
// The yellow / cyan / pink accent strip from the reference's TEAM RANK card.
export const bars = () => h('div', { class: 'bars', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));

const PHASES = {
  lobby: ['대기실', '待機室'],
  individual: ['혼자 생각', 'ひとりで考える'],
  team: ['팀 토론', '話し合い'],
  submitted: ['제출 완료', '提出完了'],
  reveal: ['정답 발표', '正解発表'],
  ranking: ['랭킹', 'ランキング'],
  standings: ['누적 순위', '累計順位'],
  final: ['최종 결과', '最終結果'],
};
export const phaseLabel = (phase) => h('span', { class: 'chip' }, inline(...PHASES[phase]));

// Falling confetti over the whole screen (end-of-game shows; the winners' phones). Returns the layer.
export function confetti(into) {
  const colors = ['#6C2BEE', '#FFD83D', '#23D9EF', '#FF4FA0', '#FFFFFF', '#9B6BFF'];
  const box = h('div', { class: 'confetti', 'aria-hidden': 'true' });
  for (let i = 0; i < 100; i++) {
    box.append(h('i', { style: `--x:${(Math.random() * 100).toFixed(1)}vw;--dx:${((Math.random() - 0.5) * 30).toFixed(1)}vw;--d:${(Math.random() * 0.9).toFixed(2)}s;--t:${(2.6 + Math.random() * 2).toFixed(2)}s;--r:${Math.round(Math.random() * 1080 - 540)}deg;background:${colors[i % colors.length]};${i % 3 ? '' : 'border-radius:50%;'}` }));
  }
  into.append(box);
  return box;
}
