import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import { Server } from 'socket.io';
import QRCode from 'qrcode';
import * as G from './game.js';
import * as db from './db.js';
import * as ai from './ai.js';

const PORT = Number(process.env.PORT) || 3000;
// On Render (RENDER is set there) a missing key would leave the host screen open at ?key=dev.
if (process.env.RENDER && !process.env.ADMIN_KEY) throw new Error('Set the ADMIN_KEY environment variable');
const ADMIN_KEY = process.env.ADMIN_KEY || 'dev';
const INDIVIDUAL_MS = (Number(process.env.INDIVIDUAL_SEC) || 180) * 1000;
const TEAM_MS = (Number(process.env.TEAM_SEC) || 300) * 1000;
const TIMED = ['individual', 'team'];
const AFTER_SUBMIT = ['submitted', 'reveal', 'ranking', 'standings'];
const RANKED = ['ranking', 'standings']; // this round's ranking, then cumulative standings
// When the host's final animations land (public/host.js podium() and mvpShow()): phones show each result from then.
const REVEAL_MS = { teams: 7500, mvp: 3200 };
const path = (p) => fileURLToPath(new URL(p, import.meta.url));

// ---------- state ----------
let topics = [];
let S; // the one live session
let timer = null;
let qr = { url: '', dataUrl: '' };

const newSession = () => ({
  id: G.newId(6),
  phase: 'lobby',
  players: {}, // pid -> {id, name, teamId}
  teams: [], // creation order: {id, name, pin, leaderId, ready}
  selectedTopicId: topics[0]?.id ?? null,
  round: null,
  history: [], // finished rounds: {no, title, scores: {teamId: score}}
});

const membersOf = (teamId) => Object.values(S.players).filter((p) => p.teamId === teamId);
// Teams that play this round. A team everyone left keeps its past scores but sits out
// (cumulative scoring then adds 0 for that round).
const playingTeams = () => S.teams.filter((t) => membersOf(t.id).length);
const teamOf = (pid) => S.teams.find((t) => t.id === S.players[pid]?.teamId);

// ---------- persistence ----------
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => db.set('session', S).catch((e) => console.error('save failed', e.message)), 300);
}
const saveTopics = () => db.set('topics', topics);

// ---------- rounds ----------
function schedule() {
  clearTimeout(timer);
  if (TIMED.includes(S.phase)) timer = setTimeout(advance, Math.max(0, S.round.endsAt - Date.now()));
}

function startRound(topic) {
  const presented = G.shuffle(topic.items.map((i) => i.id));
  S.round = {
    no: S.history.length + 1,
    topic,
    presented,
    endsAt: Date.now() + INDIVIDUAL_MS,
    individual: {}, // pid -> {order, touched}
    aggregate: {}, // teamId -> [{id, avg}]
    team: {}, // teamId -> order
    disputed: {}, // teamId -> [{id, ranks: [{name, rank}]}] | null
    results: {}, // teamId -> {score, indivAvg}
    comments: {}, // teamId -> {ko, ja}
  };
  for (const p of Object.values(S.players)) if (p.teamId) S.round.individual[p.id] = { order: [...presented], touched: false };
  S.phase = 'individual';
}

// Individual answers of members who actually moved something: [{pid, name, order}]
const locked = (teamId) => membersOf(teamId)
  .map((p) => ({ pid: p.id, name: p.name, ...S.round.individual[p.id] }))
  .filter((x) => x.touched);

function advance() {
  const R = S.round;
  if (S.phase === 'individual') {
    R.disputed ??= {}; // rounds saved before this field existed
    for (const t of playingTeams()) {
      const answers = locked(t.id);
      const orders = answers.map((x) => x.order);
      R.team[t.id] = G.aggregateOrder(orders, R.presented);
      R.aggregate[t.id] = R.team[t.id].map((id) => ({
        id,
        avg: orders.length ? G.mean(orders.map((o) => o.indexOf(id) + 1)) : null,
      }));
      R.disputed[t.id] = G.disputedItems(orders, R.team[t.id])?.map((d) => ({
        id: d.id,
        ranks: d.ranks.map((rank, i) => ({ name: answers[i].name, rank })).sort((a, b) => a.rank - b.rank),
      })) ?? null;
    }
    S.phase = 'team';
    R.endsAt = Date.now() + TEAM_MS;
  } else if (S.phase === 'team') {
    const answer = R.topic.items.map((i) => i.id);
    const players = {}; // pid -> individual points; kept for the final MVP ranking only
    for (const t of S.teams.filter((x) => R.team[x.id])) { // teams that got a starting order at the switch
      const answers = locked(t.id);
      for (const x of answers) players[x.pid] = G.points(x.order, answer);
      R.results[t.id] = {
        score: G.points(R.team[t.id], answer),
        indivAvg: G.mean(answers.map((x) => players[x.pid])),
      };
    }
    S.history.push({ no: R.no, title: R.topic.title, scores: Object.fromEntries(Object.entries(R.results).map(([id, r]) => [id, r.score])), players });
    S.phase = 'submitted';
    makeComments();
  }
  schedule();
  broadcast();
}

function detailRows(teamId) {
  const R = S.round;
  const order = R.team[teamId];
  return R.topic.items.map((it, i) => {
    const team = order.indexOf(it.id) + 1;
    return { id: it.id, name: it.name, emoji: it.emoji, team, answer: i + 1, diff: Math.abs(team - (i + 1)) };
  });
}

function makeComments() {
  const R = S.round;
  const ranked = G.rankByScore(Object.entries(R.results).map(([id, r]) => ({ id, score: r.score })));
  for (const { id, rank } of ranked) {
    if (R.comments[id]) continue;
    const r = R.results[id];
    const fallback = G.ruleComment(r);
    R.comments[id] = fallback;
    if (!ai.aiEnabled) continue;
    const team = S.teams.find((t) => t.id === id);
    ai.teamComment({
      topicTitle: R.topic.title.ko, criterion: R.topic.criterion.ko, teamName: team?.name,
      score: r.score, rank, teamCount: ranked.length,
      indivAvg: r.indivAvg == null ? null : Math.round(r.indivAvg * 10) / 10,
      rows: detailRows(id).map((x) => ({ name: x.name.ko, team: x.team, answer: x.answer })),
    }).then((c) => {
      if (S.round === R && c?.ko && c?.ja) { R.comments[id] = { ko: c.ko, ja: c.ja }; broadcast(); }
    }).catch((e) => console.error('comment failed', e.message));
  }
}

// ---------- views (what each screen may see) ----------
const publicTopic = (R) => {
  const byId = Object.fromEntries(R.topic.items.map((i) => [i.id, i]));
  return {
    type: R.topic.type, title: R.topic.title, situation: R.topic.situation, criterion: R.topic.criterion,
    items: R.presented.map((id) => ({ id, name: byId[id].name, emoji: byId[id].emoji, image: byId[id].image })),
  };
};

function rankings() {
  const R = S.round;
  const name = (id) => S.teams.find((t) => t.id === id)?.name ?? '?';
  const round = G.rankByScore(Object.entries(R.results).map(([id, r]) => ({ id, score: r.score }))).map((e) => ({
    ...e, name: name(e.id), indivAvg: R.results[e.id].indivAvg, comment: R.comments[e.id], rows: detailRows(e.id),
  }));
  // Standings before this round too, so the host can animate who moved up or down.
  const ids = S.teams.map((t) => t.id);
  const prev = G.rankByScore(G.cumulativeTotals(S.history.slice(0, -1), ids));
  const total = G.rankByScore(G.cumulativeTotals(S.history, ids)).map((e) => {
    const pos = prev.findIndex((p) => p.id === e.id);
    return { ...e, name: name(e.id), prevRank: prev[pos].rank, prevScore: prev[pos].score, prevPos: pos };
  });
  return { round, total, rounds: S.history.length };
}

// End-of-game standings: teams and individuals, cumulative over every round played.
// Points out of 100 per round, summed; a round someone didn't play adds 0.
function finalResults() {
  const teamName = (id) => S.teams.find((t) => t.id === id)?.name ?? '-';
  const teams = G.rankByScore(G.cumulativeTotals(S.history, S.teams.map((t) => t.id))).map((e) => ({ ...e, name: teamName(e.id) }));
  const rounds = S.history.map((r) => ({ scores: r.players ?? {} }));
  const pids = [...new Set(rounds.flatMap((r) => Object.keys(r.scores)))];
  const players = G.rankByScore(G.cumulativeTotals(rounds, pids)).map((e) => ({
    ...e, name: S.players[e.id]?.name ?? '?', team: teamName(S.players[e.id]?.teamId),
  }));
  return { teams, players, rounds: S.history.length };
}

function hostView() {
  const R = S.round;
  const inRound = R && !['lobby', 'final'].includes(S.phase);
  let final = null;
  if (S.phase === 'final') {
    const f = finalResults();
    // Player ids double as login tokens, so they never leave the server.
    const strip = ({ id, ...e }) => e;
    final = {
      rounds: f.rounds,
      step: S.reveal?.mvp ? 'mvp' : 'teams', // team podium first, then the MVP announcement
      teams: f.teams.filter((e) => e.rank <= 5).map(strip), // podium top 3 + runners-up
      mvp: f.players.filter((e) => e.rank === 1).map(strip),
      playerCount: f.players.length,
    };
  }
  return {
    role: 'host',
    sessionId: S.id,
    phase: S.phase,
    aiEnabled: ai.aiEnabled,
    joinUrl: qr.url,
    qr: qr.dataUrl,
    playerCount: Object.keys(S.players).length,
    teams: S.teams.map((t) => ({ id: t.id, name: t.name, members: membersOf(t.id).length, ready: t.ready })),
    topics: topics.map((t) => ({ id: t.id, title: t.title, type: t.type, count: t.items.length, reviewed: t.reviewed })),
    selectedTopicId: S.selectedTopicId,
    nextRoundNo: S.history.length + 1,
    round: inRound ? { no: R.no, endsAt: R.endsAt, topic: publicTopic(R) } : null,
    answer: inRound && ['reveal', 'ranking'].includes(S.phase)
      ? { type: R.topic.type, items: R.topic.items }
      : null,
    ranking: inRound && RANKED.includes(S.phase) ? rankings() : null,
    final,
  };
}

function playerView(pid) {
  const me = S.players[pid] ?? null;
  const team = me && teamOf(pid);
  const R = S.round;
  const v = {
    role: 'player',
    sessionId: S.id,
    phase: S.phase,
    me: me && { id: me.id, name: me.name, teamId: me.teamId },
    teams: S.teams.map((t) => ({ id: t.id, name: t.name, members: membersOf(t.id).length })),
    team: team && {
      id: team.id, name: team.name, ready: team.ready, isLeader: team.leaderId === pid,
      members: membersOf(team.id).map((p) => ({ name: p.name, leader: p.id === team.leaderId })),
    },
    round: null,
    result: null,
    final: null,
  };
  if (team && R && !['lobby', 'final'].includes(S.phase)) {
    v.round = {
      no: R.no,
      endsAt: R.endsAt,
      topic: publicTopic(R),
      myOrder: R.individual[pid]?.order ?? null,
      aggregate: R.aggregate[team.id] ?? null,
      disputed: R.disputed?.[team.id] ?? null,
      teamOrder: R.team[team.id] ?? null,
    };
  }
  if (me && S.phase === 'final') {
    const f = finalResults();
    const tm = team && f.teams.find((e) => e.id === team.id);
    const mine = f.players.find((e) => e.id === pid);
    // Phones hold each result until the big screen has revealed it, so nobody's phone spoils the show.
    const now = Date.now();
    const wait = now < (S.reveal?.teams ?? 0) ? 'teams' : !(S.reveal?.mvp && now >= S.reveal.mvp) ? 'mvp' : null;
    v.final = { rounds: f.rounds, wait, teamCount: f.teams.length, playerCount: f.players.length };
    if (wait !== 'teams') Object.assign(v.final, { teamRank: tm?.rank ?? null, teamScore: tm?.score ?? null });
    if (!wait) Object.assign(v.final, { myRank: mine?.rank ?? null, myScore: mine?.score ?? null, mvp: f.players.filter((e) => e.rank === 1).map((e) => e.name) });
  }
  if (team && RANKED.includes(S.phase) && R.results[team.id]) {
    const rk = rankings();
    const mine = rk.round.find((e) => e.id === team.id);
    v.result = { score: mine.score, rank: mine.rank, teamCount: rk.round.length, rounds: rk.rounds };
    // Cumulative rank only once the big screen shows it, so phones don't spoil the animation.
    if (S.phase === 'standings') {
      const tot = rk.total.find((e) => e.id === team.id);
      Object.assign(v.result, { total: tot.score, totalRank: tot.rank });
    }
  }
  return v;
}

// ---------- realtime ----------
const app = express();
const server = createServer(app);
const io = new Server(server, { maxHttpBufferSize: 4e6 }); // room for the MVP picture upload

function send(socket) {
  const v = socket.data.host ? hostView() : playerView(socket.data.pid);
  const json = JSON.stringify(v);
  if (json === socket.data.last) return; // skip unchanged views (e.g. other teams dragging)
  socket.data.last = json;
  socket.emit('state', { ...v, serverNow: Date.now() });
}
// only: the player ids whose screens an event can change; omitted = everyone, host included.
// With 80 phones, rebuilding every view on each drag was the main CPU cost.
function broadcast(only) {
  for (const s of io.sockets.sockets.values()) if (!only || only.has(s.data.pid)) send(s);
  save();
}

const ERR = {
  name: '닉네임을 먼저 입력하세요 / 先にニックネームを入力してください',
  phase: '지금은 할 수 없어요 / 今はできません',
  teamName: '팀 이름은 1~20자 / チーム名は1〜20文字',
  teamDup: '이미 있는 팀 이름이에요 / 同じチーム名があります',
  pin: '비밀번호는 숫자 4자리 / パスワードは数字4桁',
  pinWrong: '비밀번호가 틀렸어요 / パスワードが違います',
  inTeam: '이미 팀에 들어가 있어요 / すでにチームに入っています',
  noTeam: '팀이 없어요 / チームがありません',
  leader: '대표자만 할 수 있어요 / 代表者のみ操作できます',
  topic: '주제를 선택하세요 / トピックを選んでください',
};

const clean = (v, max) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '').slice(0, max + 1);

function lanBase(origin) {
  try {
    const u = new URL(origin);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return u.origin;
    const ip = Object.values(os.networkInterfaces()).flat().find((i) => i?.family === 'IPv4' && !i.internal)?.address;
    return ip ? `${u.protocol}//${ip}:${u.port || PORT}` : u.origin;
  } catch { return ''; }
}

async function refreshQr(base) {
  const url = `${base}/?s=${S.id}`;
  if (qr.url === url) return;
  qr = { url, dataUrl: await QRCode.toDataURL(url, { margin: 1, width: 480 }) };
}

io.on('connection', async (socket) => {
  const auth = socket.handshake.auth || {};
  if (auth.role === 'host') {
    if (auth.key !== ADMIN_KEY) { socket.emit('fatal', 'bad key'); return socket.disconnect(); }
    socket.data.host = true;
    socket.data.base = process.env.RENDER_EXTERNAL_URL || lanBase(auth.origin);
    registerHost(socket);
    await refreshQr(socket.data.base);
  } else {
    socket.data.pid = /^[\w-]{8,40}$/.test(auth.playerId || '') ? auth.playerId : null;
    if (socket.data.pid) registerPlayer(socket);
  }
  broadcast();
});

// handler(fn, scope) wraps socket events: fn returns an error string or nothing; ack gets {ok, error}.
// scope() optionally narrows who gets the new state (see broadcast).
const handler = (fn, scope) => async (arg, ack) => {
  let error;
  try { error = await fn(arg ?? {}); } catch (e) { error = e.message; }
  if (typeof ack === 'function') ack(error ? { ok: false, error } : { ok: true });
  broadcast(scope?.());
};

function registerPlayer(socket) {
  const pid = socket.data.pid;
  socket.on('setName', handler(({ name }) => {
    name = clean(name, 16);
    if (!name || name.length > 16) return '닉네임은 1~16자 / ニックネームは1〜16文字';
    S.players[pid] = { id: pid, teamId: null, ...S.players[pid], name };
  }));
  socket.on('createTeam', handler(({ name, pin }) => {
    const me = S.players[pid];
    if (!me) return ERR.name;
    if (S.phase !== 'lobby') return ERR.phase;
    if (me.teamId) return ERR.inTeam;
    name = clean(name, 20);
    if (!name || name.length > 20) return ERR.teamName;
    if (S.teams.some((t) => t.name.toLowerCase() === name.toLowerCase())) return ERR.teamDup;
    if (!/^\d{4}$/.test(pin || '')) return ERR.pin;
    const team = { id: G.newId(6), name, pin, leaderId: pid, ready: false };
    S.teams.push(team);
    me.teamId = team.id;
  }));
  socket.on('joinTeam', handler(({ teamId, pin }) => {
    const me = S.players[pid];
    if (!me) return ERR.name;
    if (me.teamId) return ERR.inTeam;
    const team = S.teams.find((t) => t.id === teamId);
    if (!team) return ERR.noTeam;
    if (team.pin !== pin) return ERR.pinWrong;
    me.teamId = team.id;
    team.leaderId ??= pid; // a team everyone left gets a new leader
    if (S.phase === 'individual') S.round.individual[pid] = { order: [...S.round.presented], touched: false };
  }));
  socket.on('leaveTeam', handler(() => {
    const team = teamOf(pid);
    if (!team) return ERR.noTeam;
    if (S.phase !== 'lobby') return ERR.phase;
    S.players[pid].teamId = null;
    const rest = membersOf(team.id);
    if (team.leaderId === pid) { team.leaderId = rest[0]?.id ?? null; team.ready = false; }
    const played = S.history.some((r) => team.id in r.scores);
    if (!rest.length && !played) S.teams = S.teams.filter((t) => t !== team);
  }));
  socket.on('ready', handler(({ ready }) => {
    const team = teamOf(pid);
    if (!team) return ERR.noTeam;
    if (team.leaderId !== pid) return ERR.leader;
    if (S.phase !== 'lobby') return ERR.phase;
    team.ready = Boolean(ready);
  }));
  socket.on('move', handler(({ itemId, to, phase }) => {
    const team = teamOf(pid);
    if (!team) return ERR.noTeam;
    if (phase && phase !== S.phase) return ERR.phase;
    if (S.phase === 'individual') {
      const mine = S.round.individual[pid];
      const next = mine && G.moveItem(mine.order, itemId, to);
      if (!next) return ERR.phase;
      mine.order = next;
      mine.touched = true;
    } else if (S.phase === 'team') {
      const next = G.moveItem(S.round.team[team.id], itemId, to);
      if (!next) return ERR.phase;
      S.round.team[team.id] = next;
      // Teammates get just the new order, not a rebuilt screen each: in team time with everyone dragging,
      // rebuilding 6-7 full views per drag was what pushed the free server's CPU to its limit.
      const members = new Set(membersOf(team.id).map((p) => p.id));
      for (const s of io.sockets.sockets.values()) if (members.has(s.data.pid)) s.emit('teamOrder', { no: S.round.no, order: next });
    } else return ERR.phase;
  }, () => (S.phase === 'team' ? new Set() : new Set([pid])))); // solo: only the mover's screen changes
}

// MVP announcement picture: uploaded on the topics page and kept in the database (never in git: it can show a
// real person). Served at /herald-image. Without an upload, a copy in private/ (git-ignored, so only on the
// computer that has it) is the default; without that either, the host draws its own character.
let herald = null;
const LOCAL_HERALD = ['herald.webp', 'herald.png', 'herald.jpg'].map((f) => path(`./private/${f}`)).find((f) => existsSync(f));
const HERALD = /^data:(image\/(?:png|webp|jpeg));base64,([A-Za-z0-9+/=]+)$/;

function registerHost(socket) {
  socket.on('herald:set', handler(async ({ dataUrl }) => {
    if (dataUrl !== null && !(typeof dataUrl === 'string' && dataUrl.length <= 3e6 && HERALD.test(dataUrl))) return '이미지를 읽을 수 없어요 / 画像を読み込めません';
    herald = dataUrl;
    await db.set('herald', dataUrl);
  }));
  socket.on('selectTopic', handler(({ id }) => {
    if (S.phase !== 'lobby') return ERR.phase;
    if (!topics.some((t) => t.id === id)) return ERR.topic;
    S.selectedTopicId = id;
  }));
  socket.on('start', handler(() => {
    if (S.phase !== 'lobby') return ERR.phase;
    const topic = topics.find((t) => t.id === S.selectedTopicId);
    if (!topic) return ERR.topic;
    if (!playingTeams().length) return ERR.noTeam;
    startRound(structuredClone(topic));
    schedule();
  }));
  socket.on('extend', handler(({ seconds }) => {
    if (!TIMED.includes(S.phase) || ![30, 60].includes(seconds)) return ERR.phase;
    S.round.endsAt += seconds * 1000;
    schedule();
  }));
  // Early end: finish the current timer now (individual -> team discussion, team -> submit).
  socket.on('skip', handler(() => {
    if (!TIMED.includes(S.phase)) return ERR.phase;
    advance();
  }));
  socket.on('reveal', handler(() => {
    if (S.phase !== 'submitted') return ERR.phase;
    S.phase = 'reveal';
  }));
  socket.on('ranking', handler(() => {
    if (!['reveal', 'standings'].includes(S.phase)) return ERR.phase; // from standings = "← 이번 문제"
    S.phase = 'ranking';
  }));
  socket.on('standings', handler(() => {
    if (S.phase !== 'ranking') return ERR.phase;
    S.phase = 'standings';
  }));
  const toLobby = () => {
    const i = topics.findIndex((t) => t.id === S.round.topic.id);
    S.selectedTopicId = topics[(i + 1) % topics.length]?.id ?? null;
    for (const t of S.teams) t.ready = false;
    S.phase = 'lobby';
  };
  socket.on('next', handler(() => {
    if (!AFTER_SUBMIT.includes(S.phase)) return ERR.phase;
    toLobby();
  }));
  // End of game: final team + individual (MVP) rankings. 'resume' undoes it, keeping all scores.
  socket.on('end', handler(() => {
    if (!S.history.length) return ERR.phase;
    if (AFTER_SUBMIT.includes(S.phase)) toLobby();
    else if (S.phase !== 'lobby') return ERR.phase;
    S.phase = 'final';
    S.reveal = { teams: Date.now() + REVEAL_MS.teams, mvp: null };
    setTimeout(broadcast, REVEAL_MS.teams);
  }));
  socket.on('mvp', handler(() => {
    if (S.phase !== 'final') return ERR.phase;
    if (S.reveal?.mvp) return;
    S.reveal = { teams: 0, ...S.reveal, mvp: Date.now() + REVEAL_MS.mvp };
    setTimeout(broadcast, REVEAL_MS.mvp);
  }));
  socket.on('resume', handler(() => {
    if (S.phase !== 'final') return ERR.phase;
    S.phase = 'lobby';
    S.reveal = null;
  }));
  socket.on('reset', handler(async () => {
    clearTimeout(timer);
    S = newSession();
    for (const s of io.sockets.sockets.values()) if (s.data.host) await refreshQr(s.data.base);
  }));

  // topic management (topics page)
  socket.on('topic:get', ({ id } = {}, ack) => ack?.(topics.find((t) => t.id === id) ?? null));
  socket.on('topic:save', handler(({ topic }) => {
    const t = G.validateTopic(topic);
    const i = topics.findIndex((x) => x.id === t.id);
    if (i >= 0) topics[i] = t; else topics.push(t);
    if (!S.selectedTopicId) S.selectedTopicId = t.id;
    return saveTopics().then(() => undefined);
  }));
  socket.on('topic:delete', handler(({ id }) => {
    topics = topics.filter((t) => t.id !== id);
    if (S.selectedTopicId === id) S.selectedTopicId = topics[0]?.id ?? null;
    return saveTopics().then(() => undefined);
  }));
  // Topics page drag-and-drop: every topic id in its new order (the game asks them in this order).
  socket.on('topic:reorder', handler(({ ids }) => {
    const byId = Object.fromEntries(topics.map((t) => [t.id, t]));
    if (!Array.isArray(ids) || ids.length !== topics.length || new Set(ids).size !== ids.length || !ids.every((id) => byId[id])) {
      return '순서를 저장할 수 없어요. 새로고침 후 다시 해 주세요 / 順番を保存できません。再読み込みしてください';
    }
    topics = ids.map((id) => byId[id]);
    return saveTopics().then(() => undefined);
  }));
  socket.on('topic:prompt', ({ theme, count } = {}, ack) => ack?.(ai.topicPrompt(clean(theme, 200), Number(count) || 7)));
  socket.on('topic:parse', ({ text } = {}, ack) => {
    try { ack?.({ ok: true, topic: ai.extractJson(String(text)) }); } catch { ack?.({ ok: false, error: 'JSON을 읽을 수 없어요 / JSONを読み取れません' }); }
  });
  socket.on('topic:generate', async ({ theme, count } = {}, ack) => {
    try { ack?.({ ok: true, topic: await ai.generateTopic(clean(theme, 200), Math.min(10, Math.max(3, Number(count) || 7))) }); } catch (e) { ack?.({ ok: false, error: e.message }); }
  });
}

// ---------- http ----------
app.get('/vendor/Sortable.min.js', (req, res) => res.sendFile(path('./node_modules/sortablejs/Sortable.min.js')));
app.get('/host', (req, res) => res.sendFile(path('./public/host.html')));
app.get('/topics', (req, res) => res.sendFile(path('./public/topics.html')));
app.get('/herald-image', (req, res) => {
  const m = herald && HERALD.exec(herald);
  res.set('Cache-Control', 'no-cache');
  if (m) return res.type(m[1]).send(Buffer.from(m[2], 'base64'));
  if (LOCAL_HERALD) return res.sendFile(LOCAL_HERALD);
  res.status(404).end();
});
app.use(express.static(path('./public')));

// ---------- boot ----------
await db.initDb();
const stored = await db.get('topics');
topics = stored ?? JSON.parse(await readFile(path('./data/seed-topics.json'), 'utf8').catch(() => '[]')).map(G.validateTopic);
if (!stored) await saveTopics();
S = (await db.get('session')) ?? newSession();
herald = await db.get('herald');
schedule(); // resumes a running timer; an expired one advances right away
server.listen(PORT, () => console.log(`consensus on http://localhost:${PORT}  host: /host?key=${ADMIN_KEY === 'dev' ? 'dev' : '***'}`));
