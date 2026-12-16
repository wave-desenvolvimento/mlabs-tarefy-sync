import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.WEBHOOK_TOKEN = 'wh';
process.env.CRON_SECRET = 'cr';
process.env.TAREFY_API_TOKEN = 'fake';
process.env.DRY_RUN = 'true';
process.env.STATUS_ACTIONS = JSON.stringify({ '1': { tool: 'approve_task', args: { task_id: '{{mlabsId}}' } } });

const calls = [];
globalThis.fetch = async (url, opts) => {
  calls.push(`${opts.method} ${url}`);
  if (url.includes('/v2/tasks/55')) return new Response(JSON.stringify({ data: { id: 55, title: '[mLabs #m9] Ajuste', status: 1 } }));
  if (url.includes('/v2/tasks/56')) return new Response(JSON.stringify({ data: { id: 56, title: 'Tarefa normal', status: 1 } }));
  if (url.includes('/v2/comments/')) return new Response(JSON.stringify({ data: [] }));
  return new Response('{}');
};

const { default: webhook } = await import('../api/webhooks/tarefy.js');
const { default: cron } = await import('../api/cron/poll-mlabs.js');

function mockRes() {
  const r = { code: 0, body: null };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

test('webhook recusa token errado', async () => {
  const res = mockRes();
  await webhook({ method: 'POST', headers: { 'x-webhook-token': 'x' }, body: { taskId: 55 } }, res);
  assert.equal(res.code, 401);
});

test('webhook de tarefa do mLabs finalizada aciona a ferramenta (dry run)', async () => {
  const res = mockRes();
  await webhook({ method: 'POST', headers: { 'x-webhook-token': 'wh' }, body: { taskId: 55 } }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.mlabsId, 'm9');
  assert.deepEqual(res.body.args, { task_id: 'm9' });
  assert.equal(res.body.dryRun, true);
});

test('webhook ignora tarefa que não veio do mLabs', async () => {
  const res = mockRes();
  await webhook({ method: 'POST', headers: { 'x-webhook-token': 'wh' }, body: { taskId: 56 } }, res);
  assert.equal(res.body.ignored, true);
});

test('cron exige CRON_SECRET', async () => {
  const res = mockRes();
  await cron({ headers: {} }, res);
  assert.equal(res.code, 401);
});
