import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicNumber } from '../lib/delivery.js';

test('publicNumber lê o número público quando vier no detalhe', () => {
  assert.equal(publicNumber({ number: 31538 }), 31538);
  assert.equal(publicNumber({ idTask: '31538' }), 31538);
  assert.equal(publicNumber({ id: 607980 }), undefined);
});
