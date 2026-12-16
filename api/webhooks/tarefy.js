import { config } from '../../lib/config.js';
import { handleTarefyUpdate } from '../../lib/sync.js';

// Recebe as ações de webhook do Tarefy (evento TASK_UPDATED).
// Payload template sugerido na ação: {"taskId":"{{task.id}}"}
// Header extra sugerido: {"X-Webhook-Token":"<WEBHOOK_TOKEN>"}
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'use POST' });

  const token = req.headers['x-webhook-token'] || req.query?.token;
  if (!config.webhookToken || token !== config.webhookToken) {
    return res.status(401).json({ error: 'token inválido' });
  }

  const body = typeof req.body === 'string' ? safeParse(req.body) : req.body || {};
  const taskId = body.taskId ?? body.task_id ?? body.task?.id ?? body.id;
  if (!taskId) return res.status(400).json({ error: 'taskId ausente no payload' });

  try {
    const result = await handleTarefyUpdate(String(taskId));
    return res.status(200).json(result);
  } catch (err) {
    console.error('[webhook]', err);
    return res.status(500).json({ error: err.message });
  }
}

function safeParse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}
