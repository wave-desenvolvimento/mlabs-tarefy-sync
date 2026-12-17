import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { config } from './config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isRateLimit = (e) => /rate_limit|429|too many/i.test(String(e?.message || e));

// Repete quando o mLabs devolve rate limit (esperando 3s, 8s e 15s).
async function withRetry(fn) {
  for (const wait of [3000, 8000, 15000, null]) {
    try {
      return await fn();
    } catch (e) {
      if (!isRateLimit(e) || wait === null) throw e;
      await sleep(wait);
    }
  }
}

// Abre uma conexão com o MCP da mLabs, roda fn e fecha. Em serverless cada execução abre a sua.
export async function withMlabs(fn) {
  if (!config.mlabs.token) throw new Error('MLABS_MCP_TOKEN não configurado');
  const transport = new StreamableHTTPClientTransport(new URL(config.mlabs.url), {
    requestInit: { headers: { Authorization: `Bearer ${config.mlabs.token}` } },
  });
  const client = new Client({ name: 'mlabs-tarefy-sync', version: '0.1.0' });
  await withRetry(() => client.connect(transport));
  try {
    return await fn({
      listTools: async () => (await withRetry(() => client.listTools())).tools,
      callTool: async (name, args = {}) => {
        const result = await withRetry(() => client.callTool({ name, arguments: args }));
        if (result.isError) {
          const msg = (result.content || []).map((c) => c.text).filter(Boolean).join(' ');
          throw new Error(`mLabs ${name} retornou erro: ${msg || 'sem detalhe'}`);
        }
        return result;
      },
    });
  } finally {
    await client.close().catch(() => {});
  }
}
