import { withMlabs } from '../lib/mlabs.js';
import { tarefy } from '../lib/tarefy.js';

// Lista ferramentas do MCP da mLabs e opções de criação do Tarefy usando os tokens da Vercel.
// Só responde com DISCOVER_ENABLED=true. Ligue, consulte e desligue em seguida.
//   /api/discover                       -> ferramentas mLabs + opções Tarefy
//   /api/discover?call=TOOL&args={...}  -> chama uma ferramenta da mLabs e mostra a resposta
export default async function handler(req, res) {
  if (process.env.DISCOVER_ENABLED !== 'true') return res.status(404).json({ error: 'desativado' });

  const out = {};
  try {
    if (req.query?.call) {
      const args = req.query.args ? JSON.parse(req.query.args) : {};
      out.result = await withMlabs((m) => m.callTool(String(req.query.call), args));
      return res.status(200).json(out);
    }
    out.mlabsTools = await withMlabs(async (m) =>
      (await m.listTools()).map((t) => ({ name: t.name, description: t.description, params: t.inputSchema?.properties || {} })),
    ).catch((e) => ({ erro: e.message }));
    out.tarefyCreationOptions = await tarefy.creationOptions().catch((e) => ({ erro: e.message }));
    out.tarefyTeams = await tarefy.teamOptions().catch((e) => ({ erro: e.message }));
    return res.status(200).json(out);
  } catch (err) {
    return res.status(500).json({ error: err.message, ...out });
  }
}
