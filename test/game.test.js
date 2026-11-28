import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveItem, scoreOrder, aggregateOrder, disputedItems, rankByScore, cumulativeTotals, ruleComment, validateTopic } from '../game.js';

test('score uses absolute differences (rules example = 4)', () => {
  // answer: B=1, C=2, A=3; team: A=1, B=2, C=3
  assert.equal(scoreOrder(['A', 'B', 'C'], ['B', 'C', 'A']), 4);
  assert.equal(scoreOrder(['B', 'C', 'A'], ['B', 'C', 'A']), 0);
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

test('ranks share ties (1, 1, 3)', () => {
  const r = rankByScore([{ id: 'x', score: 4 }, { id: 'y', score: 2 }, { id: 'z', score: 2 }]);
  assert.deepEqual(r.map((e) => [e.id, e.rank]), [['y', 1], ['z', 1], ['x', 3]]);
});

test('cumulative: missing round counts as that round worst', () => {
  const rounds = [{ scores: { t1: 2, t2: 6 } }, { scores: { t1: 3, t2: 1, t3: 0 } }];
  assert.deepEqual(cumulativeTotals(rounds, ['t1', 't2', 't3']), [
    { id: 't1', score: 5 }, { id: 't2', score: 7 }, { id: 't3', score: 6 },
  ]);
});

test('rule comment reflects discussion effect', () => {
  assert.match(ruleComment({ score: 0, indivAvg: 4 }).ko, /완벽/);
  assert.match(ruleComment({ score: 2, indivAvg: 5 }).ja, /3点良く/);
  assert.match(ruleComment({ score: 5, indivAvg: 2 }).ko, /3점 더 좋/);
});

test('validateTopic requires bilingual text and sources for facts, and hides answer in ids', () => {
  const bi = (s) => ({ ko: s, ja: s });
  const topic = {
    type: 'fact', title: bi('t'), situation: bi('s'), criterion: bi('c'), asOf: bi('2025'),
    items: ['x', 'y', 'z'].map((n) => ({ id: n, name: bi(n) })),
    sources: [{ label: 'src', url: 'https://example.org' }],
  };
  const v = validateTopic(topic);
  assert.equal(v.items.length, 3);
  assert.notEqual(v.items[0].id, 'x');
  assert.throws(() => validateTopic({ ...topic, sources: [] }), /출처/);
  assert.throws(() => validateTopic({ ...topic, title: { ko: 'only ko' } }), /제목/);
});
