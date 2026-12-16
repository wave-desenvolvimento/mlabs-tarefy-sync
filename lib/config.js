// Toda a configuração vem de variáveis de ambiente (Vercel > Settings > Environment Variables).
// Valores de exemplo (COLE_AQUI, PREENCHER) contam como não preenchidos.

const PLACEHOLDERS = new Set(['COLE_AQUI', 'PREENCHER', '']);
for (const [k, v] of Object.entries(process.env)) {
  if (PLACEHOLDERS.has(String(v).trim()) && /^(MLABS|TAREFY|WEBHOOK|CRON|STATUS|DISCOVER)/.test(k)) delete process.env[k];
}

function json(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`Variável ${name} não é um JSON válido`);
  }
}

function list(name) {
  return (process.env[name] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const config = {
  mlabs: {
    url: process.env.MLABS_MCP_URL || 'https://mcp.mlabs.io/mcp',
    token: process.env.MLABS_MCP_TOKEN,
    // Ferramenta do MCP que lista as pendências que devem virar tarefa no Tarefy.
    listTool: process.env.MLABS_TOOL_LIST,
    listArgs: json('MLABS_TOOL_LIST_ARGS', {}),
  },
  tarefy: {
    apiUrl: (process.env.TAREFY_API_URL || 'https://app.tarefy.com/nodeapi').replace(/\/$/, ''),
    token: process.env.TAREFY_API_TOKEN,
    projectId: process.env.TAREFY_PROJECT_ID,
    columnId: process.env.TAREFY_COLUMN_ID,
    responsibleIds: list('TAREFY_RESPONSIBLE_IDS'),
    typeId: process.env.TAREFY_TYPE_ID || undefined,
    clientId: process.env.TAREFY_CLIENT_ID || undefined,
    appUrl: 'https://app.tarefy.com/task',
  },
  // O que fazer no mLabs quando a tarefa do Tarefy chega num status.
  // Status do Tarefy: 0 = aberta, 1 = finalizada, 2 = em validação.
  // Exemplo: {"1":{"tool":"approve_task","args":{"task_id":"{{mlabsId}}"}}}
  statusActions: json('STATUS_ACTIONS', {}),
  webhookToken: process.env.WEBHOOK_TOKEN,
  cronSecret: process.env.CRON_SECRET,
  dryRun: process.env.DRY_RUN === 'true',
};

export function requireEnv(...names) {
  const missing = names.filter((n) => !process.env[n]);
  if (missing.length) throw new Error(`Faltam variáveis de ambiente: ${missing.join(', ')}`);
}
