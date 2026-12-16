import { config } from '../lib/config.js';

// Mostra só se cada variável está preenchida, nunca o valor.
export default function handler(req, res) {
  const has = (v) => Boolean(v && (Array.isArray(v) ? v.length : true));
  res.status(200).json({
    ok: true,
    mlabsToken: has(config.mlabs.token),
    mlabsListTool: config.mlabs.listTool || null,
    tarefyToken: has(config.tarefy.token),
    tarefyProject: has(config.tarefy.projectId),
    tarefyColumn: has(config.tarefy.columnId),
    tarefyResponsibles: config.tarefy.responsibleIds.length,
    statusActions: Object.keys(config.statusActions),
    webhookToken: has(config.webhookToken),
    cronSecret: has(config.cronSecret),
    dryRun: config.dryRun,
  });
}
