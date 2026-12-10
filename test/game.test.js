import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveItem, scoreOrder, points, aggregateOrder, disputedItems, rankByScore, cumulativeTotals, ruleComment, validateTopic } from '../game.js';

test('score uses absolute differences (rules example = 4)', () => {
  // answer: B=1, C=2, A=3; team: A=1, B=2, C=3
  assert.equal(scoreOrder(['A', 'B', 'C'], ['B', 'C', 'A']), 4);
  assert.equal(scoreOrder(['B', 'C', 'A'], ['B', 'C', 'A']), 0);
});

test('points: 100 for the answer order, 0 for exactly reversed, higher is closer', () => {
  const answer = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  assert.equal(points(answer, answer), 100);
  assert.equal(points([...answer].reverse(), answer), 0);
  assert.equal(points(['b', 'a', 'c', 'd', 'e', 'f', 'g'], answer), 92); // distance 2 of max 24
  assert.equal(points(['x', 'y'].slice(0, 1), ['x']), 100);
});

test('moveItem moves and rejects bad input', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c'], 'c', 0), ['c', 'a', 'b']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 'a', 2), ['b', 'c', 'a']);
  assert.equal(moveItem(['a', 'b'], 'x', 0), null);
  assert.equal(moveItem(['a', 'b'], 'a', 2), null);
  assert.equal(moveItem(['a', 'b'], 'a', 0.5), null);
});

test('aggregate sorts by average rank, ties keep presented order', () => {
  const presented = ['a', 'b', 'c'];
  assert.deepEqual(aggregateOrder([['c', 'a', 'b'], ['c', 'b', 'a']], presented), ['c', 'a', 'b']);
  assert.deepEqual(aggregateOrder([], presented), presented);
});

test('disputed items: widest spread first, needs 2+ answers', () => {
  const base = ['a', 'b', 'c', 'd'];
  // a: 1,4 (spread 3)  b: 2,2 (0)  c: 3,1 (2)  d: 4,3 (1)
  const hot = disputedItems([['a', 'b', 'c', 'd'], ['c', 'b', 'd', 'a']], base);
  assert.deepEqual(hot.map((x) => [x.id, x.ranks]), [['a', [1, 4]], ['c', [3, 1]]]);
  assert.deepEqual(disputedItems([base, base], base), []);
  assert.equal(disputedItems([base], base), null);
});

test('highest score ranks first; ties share a rank (1, 1, 3)', () => {
  const r = rankByScore([{ id: 'x', score: 40 }, { id: 'y', score: 90 }, { id: 'z', score: 90 }]);
  assert.deepEqual(r.map((e) => [e.id, e.rank]), [['y', 1], ['z', 1], ['x', 3]]);
});

test('cumulative: a missed round adds 0', () => {
  const rounds = [{ scores: { t1: 80, t2: 60 } }, { scores: { t1: 70, t2: 90, t3: 50 } }];
  assert.deepEqual(cumulativeTotals(rounds, ['t1', 't2', 't3']), [
    { id: 't1', score: 150 }, { id: 't2', score: 150 }, { id: 't3', score: 50 },
  ]);
});

test('rule comment reflects discussion effect', () => {
  assert.match(ruleComment({ score: 100, indivAvg: 60 }).ko, /완벽/);
  assert.match(ruleComment({ score: 80, indivAvg: 50 }).ja, /30点良く/);
  assert.match(ruleComment({ score: 40, indivAvg: 70 }).ko, /30점 더 좋/);
});

test('validateTopic requires bilingual text, keeps sources optional, and hides answer in ids', () => {
  const bi = (s) => ({ ko: s, ja: s });
  const topic = {
    type: 'fact', title: bi('t'), situation: bi('s'), criterion: bi('c'), asOf: bi('2025'),
    items: ['x', 'y', 'z'].map((n) => ({ id: n, name: bi(n) })),
    sources: [{ label: 'src', url: 'https://example.org' }],
  };
  const v = validateTopic(topic);
  assert.equal(v.items.length, 3);
  assert.notEqual(v.items[0].id, 'x');
  assert.doesNotThrow(() => validateTopic({ ...topic, sources: [], asOf: undefined })); // sources and asOf are optional
  assert.doesNotThrow(() => validateTopic({ ...topic, sources: [{ label: '', url: '' }], asOf: { ko: '', ja: '' } })); // the editor's blanks
  assert.throws(() => validateTopic({ ...topic, sources: [{ label: 'x', url: 'ftp://x' }] }), /출처/);
  assert.throws(() => validateTopic({ ...topic, title: { ko: 'only ko' } }), /제목/);
});
