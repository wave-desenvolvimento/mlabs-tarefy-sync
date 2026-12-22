import { config } from '../../lib/config.js';
import { pollMlabs } from '../../lib/sync.js';

// Chamado pelo Vercel Cron (ou por um agendador externo) para puxar pendências do mLabs.
// Se CRON_SECRET estiver configurado, exige "Authorization: Bearer <CRON_SECRET>" (ou ?key=).
// Sem ele o endpoint fica aberto; a execução é idempotente (não duplica tarefas).
export default async function handler(req, res) {
  if (config.cronSecret) {
    const auth = req.headers.authorization || '';
    const ok = auth === `Bearer ${config.cronSecret}` || req.query?.key === config.cronSecret;
    if (!ok) return res.status(401).json({ error: 'não autorizado' });
  }
  // ?dry=1 simula esta execução mesmo com DRY_RUN=false (para conferir antes de criar).
  if (req.query?.dry === '1') config.dryRun = true;
  // ?backfill=1 preenche a data desejada das tarefas antigas que estão sem data.
  config.backfillDue = req.query?.backfill === '1';
  // ?fixresp=1 tira a Dora das tarefas e garante Caique ou Chris; ?schemas=1 (só com dry) mostra o formato das ferramentas do mLabs.
  config.fixResponsibles = req.query?.fixresp === '1';
  config.showSchemas = req.query?.schemas === '1';
  try {
    const summary = await pollMlabs();
    return res.status(200).json(summary);
  } catch (err) {
    console.error('[cron]', err);
    return res.status(500).json({ error: err.message });
  }
}
