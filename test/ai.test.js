import test from 'node:test';
import assert from 'node:assert/strict';
import { extractJson } from '../ai.js';

test('extractJson reads a topic from a reply, a fenced block, or a pasted list of topics', () => {
  assert.deepEqual(extractJson('Here it is: {"a": 1} hope that helps'), { a: 1 });
  assert.deepEqual(extractJson('```json\n{"a": [1, 2]}\n```'), { a: [1, 2] });
  assert.deepEqual(extractJson('  [{"id": "x"}, {"id": "y"}]  '), [{ id: 'x' }, { id: 'y' }]);
  assert.deepEqual(extractJson('```json\n[{"id": "x"}]\n```'), [{ id: 'x' }]);
});
