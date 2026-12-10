// Pure game logic: no I/O, so it can be unit tested.
import { randomBytes } from 'node:crypto';

export const newId = (n = 6) => randomBytes(n).toString('base64url').slice(0, n);

export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Returns a new order with itemId moved to index `to`, or null if the move is invalid.
export function moveItem(order, itemId, to) {
  const from = order.indexOf(itemId);
  if (from < 0 || !Number.isInteger(to) || to < 0 || to >= order.length) return null;
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, itemId);
  return next;
}

// Distance: sum of |rank in order - rank in answer| over all items. 0 = same order as the answer.
export function scoreOrder(order, answer) {
  return answer.reduce((sum, id, i) => sum + Math.abs(order.indexOf(id) - i), 0);
}

// Points out of 100, higher wins: 100 = the answer's order, 0 = exactly reversed
// (the farthest any order can be: floor(n²/2)). Same ranking as distance, easier to read.
export function points(order, answer) {
  const worst = Math.floor(answer.length ** 2 / 2);
  return worst ? Math.round(100 * (1 - scoreOrder(order, answer) / worst)) : 100;
}

// Team starting order: items sorted by average rank across members; ties keep presented order.
export function aggregateOrder(orders, presented) {
  if (!orders.length) return [...presented];
  const avg = (id) => orders.reduce((s, o) => s + o.indexOf(id), 0) / orders.length;
  return [...presented].sort((a, b) => avg(a) - avg(b) || presented.indexOf(a) - presented.indexOf(b));
}

// Discussion starters: items whose individual ranks are furthest apart (max − min ≥ 2), widest first.
// null when fewer than 2 people answered (nothing to compare); ties keep `base` order.
export function disputedItems(orders, base, limit = 3) {
  if (orders.length < 2) return null;
  return base
    .map((id) => {
      const ranks = orders.map((o) => o.indexOf(id) + 1);
      return { id, ranks, spread: Math.max(...ranks) - Math.min(...ranks) };
    })
    .filter((x) => x.spread >= 2)
    .sort((a, b) => b.spread - a.spread)
    .slice(0, limit);
}

// [{id, score}] -> highest score first, with competition ranks (1, 1, 3).
export function rankByScore(entries) {
  const sorted = [...entries].sort((a, b) => b.score - a.score);
  return sorted.map((e) => ({ ...e, rank: sorted.findIndex((x) => x.score === e.score) + 1 }));
}

// rounds: [{scores: {id: points}}]. A round someone didn't play adds 0.
export function cumulativeTotals(rounds, ids) {
  return ids.map((id) => ({ id, score: rounds.reduce((sum, r) => sum + (r.scores[id] ?? 0), 0) }));
}

export const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// Used when no API key is set: one bilingual line from score and discussion effect.
export function ruleComment({ score, indivAvg }) {
  if (score === 100) return { ko: '완벽한 합의! 정답과 100% 일치했어요.', ja: '完璧な合意!正解と完全に一致しました。' };
  if (indivAvg == null) return { ko: `${score}점! 다음엔 개인 답안도 꼭 만들어 봐요.`, ja: `${score}点!次は個人の答えもぜひ作ってみましょう。` };
  const d = Math.round((score - indivAvg) * 10) / 10; // > 0: the team beat its members' average
  if (d > 0) return { ko: `토론으로 개인 평균보다 ${d}점 좋아졌어요. 대화의 힘!`, ja: `話し合いで個人平均より${d}点良くなりました。対話の力!` };
  if (d < 0) return { ko: `개인 평균이 ${-d}점 더 좋았어요. 소수 의견에도 귀 기울여 봐요.`, ja: `個人平均の方が${-d}点良かったです。少数意見にも耳を傾けてみましょう。` };
  return { ko: '토론 전후 점수가 같아요. 처음부터 생각이 잘 맞았네요.', ja: '話し合いの前後で同じ点数。最初から息がぴったりでした。' };
}

const str = (v, max) => typeof v === 'string' && v.trim() && v.trim().length <= max;
const bi = (v, max = 600) => v && str(v.ko, max) && str(v.ja, max);
const biOpt = (v, max = 600) => v == null || bi(v, max);
const pickBi = (v) => (v ? { ko: v.ko.trim(), ja: v.ja.trim() } : undefined);

// Validates a topic from the editor, a pasted JSON, or the AI. Items are in answer order.
// Item ids are reassigned randomly so they can never hint at the answer.
export function validateTopic(t) {
  const fail = (msg) => { throw new Error(msg); };
  if (!t || typeof t !== 'object') fail('주제 형식이 아닙니다 / トピック形式ではありません');
  if (!['fact', 'judgment'].includes(t.type)) fail('type은 fact 또는 judgment / typeは fact か judgment');
  const labels = { title: '제목 / タイトル', situation: '상황 설명 / 状況説明', criterion: '순서 기준 / 並べる基準' };
  for (const k of Object.keys(labels)) {
    if (!bi(t[k])) fail(`${labels[k]}: 한국어·일본어 모두 필요 / 韓国語・日本語の両方が必要`);
  }
  if (!Array.isArray(t.items) || t.items.length < 3 || t.items.length > 12) fail('항목은 3~12개 / 項目は3〜12個');
  const items = t.items.map((it, i) => {
    if (!bi(it?.name, 80)) fail(`${i + 1}번 항목 이름 / ${i + 1}番目の項目名`);
    if (!biOpt(it.desc) || !biOpt(it.fact)) fail(`${i + 1}번 항목 설명 / ${i + 1}番目の説明`);
    if (it.image != null && it.image !== '' && !/^(https:\/\/|data:image\/)/.test(it.image)) fail(`${i + 1}번 이미지 주소 / 画像URL`);
    return {
      id: newId(8),
      name: pickBi(it.name),
      desc: pickBi(it.desc),
      fact: pickBi(it.fact),
      emoji: typeof it.emoji === 'string' ? it.emoji.slice(0, 8) : '',
      image: it.image || '',
    };
  });
  // Reference period (asOf) and sources are optional and no longer shown; older topics may still carry them.
  const blank = (v) => !v || (!String(v.ko ?? '').trim() && !String(v.ja ?? '').trim());
  if (!blank(t.asOf) && !bi(t.asOf)) fail('기준 시점: 한국어·일본어 모두 필요 / 基準時点: 韓国語・日本語の両方が必要');
  const sources = (Array.isArray(t.sources) ? t.sources : []).filter((s) => s?.label?.trim() || s?.url?.trim()).map((s) => {
    if (!str(s?.label, 200) || !/^https?:\/\//.test(s.url || '')) fail('출처는 label과 http(s) url 필요 / 出典はlabelとurlが必要');
    return { label: s.label.trim(), url: s.url.trim() };
  });
  return {
    id: typeof t.id === 'string' && /^[\w-]{1,40}$/.test(t.id) ? t.id : newId(8),
    type: t.type,
    title: pickBi(t.title),
    situation: pickBi(t.situation),
    criterion: pickBi(t.criterion),
    asOf: blank(t.asOf) ? undefined : pickBi(t.asOf),
    items,
    sources,
    reviewed: t.reviewed === true,
  };
}
