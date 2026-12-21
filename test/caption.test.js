import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionFromComments, existingCaption } from '../lib/delivery.js';
import { isRecent } from '../lib/sync.js';

test('legenda vem do comentário mais recente que começa com Legenda:', () => {
  const c = ['<p>oi</p>', '<p>Legenda: primeira</p>', '<p><strong>Legenda:</strong> Outono pede viagem<br>#Buson</p>', '<p>ok</p>'];
  assert.equal(captionFromComments(c), 'Outono pede viagem\n#Buson');
  assert.equal(captionFromComments(['<p>sem nada</p>']), null);
  assert.equal(captionFromComments(['<p>legenda:   </p>']), null);
});

test('legenda já existente no mLabs', () => {
  assert.equal(existingCaption({ text: '' , captions: [{ channelSourceKey: 'instagram_feed', text: '' }] }), false);
  assert.equal(existingCaption({ captions: [{ channelSourceKey: 'instagram_feed', text: 'oi' }] }), true);
  assert.equal(existingCaption({ text: 'oi' }), true);
});

test('só demandas a partir de dezembro', () => {
  const since = '2026-12-01T00:00:00-03:00';
  assert.equal(isRecent({ createdAt: '2026-02-10T10:00:00Z' }, since), false);
  assert.equal(isRecent({ createdAt: '2026-12-02T10:00:00Z' }, since), true);
  assert.equal(isRecent({ date: '2026-03-01T10:00:00Z' }, since), false);
  assert.equal(isRecent({ title: 'sem data' }, since), true);
});

import { dueDateOf, isStale } from '../lib/sync.js';
test('data desejada e demandas vencidas', () => {
  assert.equal(dueDateOf('2026-12-16T20:00:00.000Z'), '2026-12-16');
  assert.equal(dueDateOf('2026-12-31T02:00:00.000Z'), '2026-12-30');
  const now = Date.parse('2026-12-21T18:00:00Z');
  assert.equal(isStale({ date: '2026-12-16T20:00:00Z', status: 'waiting_external_approve' }, now), true);
  assert.equal(isStale({ date: '2026-12-16T20:00:00Z', status: 'waiting_for_content' }, now), false);
  assert.equal(isStale({ date: '2026-12-21T20:00:00Z', status: 'waiting_external_approve' }, now), false);
});
