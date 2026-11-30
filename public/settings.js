// Gear button + floating settings popup: sound on/off and volume (big screen), main language, nickname (players).
// Every change applies the moment it is made; nothing goes to the server except a new nickname.
// The popup is attached to <body>, outside #app, so screens re-rendering on each state update never close it.
import { h, t, inline, mainLang, setMainLang, showBoth, setShowBoth, pair } from './common.js';

const NS = 'http://www.w3.org/2000/svg';
const icon = (...paths) => {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  for (const d of paths) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); }
  return s;
};
const gearPath = () => { // 8-tooth gear with a hole (even-odd fill)
  const pts = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 2 * Math.PI;
    for (const [da, r] of [[-0.24, 7.6], [-0.15, 10.4], [0.15, 10.4], [0.24, 7.6]]) pts.push(`${(12 + r * Math.cos(a + da)).toFixed(2)} ${(12 + r * Math.sin(a + da)).toFixed(2)}`);
  }
  return `M${pts.join('L')}Z M15.3 12a3.3 3.3 0 1 0-6.6 0a3.3 3.3 0 1 0 6.6 0Z`;
};
const SPEAKER = 'M3.5 9.2h3.8L12 5.3v13.4l-4.7-3.9H3.5z';

// opts.sound: the sound.js module (big screen only; phones play no sound)
// opts.nickname: { get() -> current name or null, set(name) -> Promise<ok> }  (players only)
// opts.onLang: called after the main language changes (for text built at render time)
export function gearButton(opts = {}) {
  const gear = h('button', { class: 'gear', type: 'button', 'aria-label': '설정 · 設定', 'aria-haspopup': 'dialog' }, icon(gearPath()));
  gear.addEventListener('click', () => openSettings(gear, opts));
  return gear;
}

function openSettings(gear, { sound, nickname, onLang }) {
  document.querySelector('.settings-layer')?.remove();
  const close = () => { layer.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => e.key === 'Escape' && close();
  document.addEventListener('keydown', onKey);

  // sound: switch, then the volume slider underneath (dimmed while off)
  let audio = null;
  if (sound) {
    const sw = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(sound.soundOn()), 'aria-label': '음향 · サウンド' });
    const vol = h('input', { class: 'volume', type: 'range', min: 0, max: 100, step: 1, value: sound.soundVolume(), 'aria-label': '볼륨 · 音量' });
    const volRow = h('div', { class: `volume-row${sound.soundOn() ? '' : ' off'}` },
      icon(SPEAKER), vol, icon(SPEAKER, 'M15.2 9.3a3.8 3.8 0 0 1 0 5.4', 'M17.9 6.6a7.6 7.6 0 0 1 0 10.8'));
    const paint = () => { vol.style.setProperty('--v', `${vol.value}%`); vol.disabled = !sound.soundOn(); };
    sw.addEventListener('click', () => {
      sound.setSoundOn(!sound.soundOn());
      sw.setAttribute('aria-checked', String(sound.soundOn()));
      volRow.classList.toggle('off', !sound.soundOn());
      paint();
    });
    vol.addEventListener('input', () => { sound.setVolume(Number(vol.value)); paint(); });
    paint();
    audio = h('section', { class: 'set-block' }, h('div', { class: 'set-row' }, h('div', { class: 'set-label' }, inline('음향', 'サウンド')), sw), volRow);
  }

  const relabel = []; // plain-text labels (placeholders) follow the language settings while the popup is open
  const changed = () => { relabel.forEach((f) => f()); onLang?.(); };
  // main language: two segments, the chosen one highlighted
  const langBtn = (lang, label) => {
    const b = h('button', { type: 'button', lang, 'aria-pressed': String(mainLang() === lang) }, label);
    b.addEventListener('click', () => {
      setMainLang(lang);
      for (const x of seg.children) x.setAttribute('aria-pressed', String(x === b));
      changed();
    });
    return b;
  };
  const seg = h('div', { class: 'seg', role: 'group' }, langBtn('ko', '한국어'), langBtn('ja', '日本語'));
  // show both languages, or only the main one
  const both = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(showBoth()), 'aria-label': '둘 다 표시 · 両方表示' });
  both.addEventListener('click', () => {
    setShowBoth(!showBoth());
    both.setAttribute('aria-checked', String(showBoth()));
    changed();
  });

  // nickname: shows the current one; the new one is saved on the server (every screen shows it)
  let nick = null;
  const current = nickname?.get();
  if (current) {
    const now = h('p', { class: 'nick-now' });
    const showNow = (name) => now.replaceChildren(t(`현재 닉네임: ${name}`, `現在のニックネーム: ${name}`));
    showNow(current);
    const field = h('input', { maxlength: 16, required: true, autocomplete: 'nickname' });
    relabel.push(() => { field.placeholder = pair('새 닉네임', '新しいニックネーム', ' / '); });
    nick = h('section', { class: 'set-block' },
      h('div', { class: 'set-label' }, inline('닉네임 변경', 'ニックネーム変更')), now,
      h('form', {
        class: 'nick-form',
        onsubmit: async (e) => {
          e.preventDefault();
          const name = field.value.trim();
          if (name && await nickname.set(name)) { showNow(name); field.value = ''; }
        },
      }, field, h('button', { class: 'primary' }, t('변경', '変更'))));
  }

  const card = h('div', { class: 'settings', role: 'dialog', 'aria-label': '설정 · 設定' },
    h('div', { class: 'set-head' },
      h('h3', null, inline('설정', '設定')),
      h('button', { class: 'set-close', type: 'button', 'aria-label': '닫기 · 閉じる', onclick: () => close() }, '✕')),
    audio,
    h('section', { class: 'set-block' }, h('div', { class: 'set-label' }, inline('주 언어', 'メイン言語')), seg,
      h('div', { class: 'set-row' }, h('div', { class: 'set-sub' }, inline('두 언어 모두 표시', '両方の言語を表示')), both)),
    nick);
  relabel.forEach((f) => f());
  const layer = h('div', { class: 'settings-layer' }, card);
  layer.addEventListener('click', (e) => e.target === layer && close());
  const r = gear.getBoundingClientRect(); // float just under the gear, right edges aligned
  card.style.top = `${r.bottom + 10}px`;
  card.style.right = `${Math.max(8, innerWidth - r.right)}px`;
  document.body.append(layer);
}
