import { config } from '../../lib/config.js';
import { pollMlabs } from '../../lib/sync.js';

// Chamado pelo Vercel Cron (ou por um agendador externo) para puxar pendências do mLabs.
// A Vercel envia "Authorization: Bearer <CRON_SECRET>" quando CRON_SECRET está configurado.
export default async function handler(req, res) {
  const auth = req.headers.authorization || '';
  if (!config.cronSecret || auth !== `Bearer ${config.cronSecret}`) {
    return res.status(401).json({ error: 'não autorizado' });
  }
  try {
    const summary = await pollMlabs();
    return res.status(200).json(summary);
  } catch (err) {
    console.error('[cron]', err);
    return res.status(500).json({ error: err.message });
  }
}
