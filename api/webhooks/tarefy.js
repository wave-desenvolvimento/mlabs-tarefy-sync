import { config } from '../../lib/config.js';
import { handleTarefyUpdate } from '../../lib/sync.js';

// Recebe as ações de webhook do Tarefy (evento TASK_UPDATED).
// Payload template sugerido na ação: {"taskId":"{{task.id}}"}
// Se WEBHOOK_TOKEN estiver configurado, exige o header X-Webhook-Token igual a ele.
// Sem WEBHOOK_TOKEN o endpoint aceita a chamada: ele só usa o taskId para reler a tarefa
// na API do Tarefy, então um chamado falso não consegue inventar status nem dados.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'use POST' });

  if (config.webhookToken) {
    const token = req.headers['x-webhook-token'] || req.query?.token;
    if (token !== config.webhookToken) return res.status(401).json({ error: 'token inválido' });
  }

  // ?dry=1 mostra o que faria no mLabs sem executar (para testar a volta).
  if (req.query?.dry === '1') config.dryRun = true;

  const body = typeof req.body === 'string' ? safeParse(req.body) : req.body || {};
  const taskId = body.taskId ?? body.task_id ?? body.task?.id ?? body.id ?? req.query?.taskId;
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
