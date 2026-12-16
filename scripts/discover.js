// Lista as ferramentas do MCP da mLabs, ou chama uma para ver o formato da resposta.
//   npm run discover                      -> lista ferramentas (nome, descrição, parâmetros)
//   npm run discover -- tarefas           -> filtra por palavra
//   npm run discover -- call <tool> '{}'  -> chama a ferramenta e imprime o resultado
import { withMlabs } from '../lib/mlabs.js';
import { extractMlabsItems } from '../lib/mapping.js';

const [cmd, ...rest] = process.argv.slice(2);

await withMlabs(async (mlabs) => {
  if (cmd === 'call') {
    const [tool, argsJson = '{}'] = rest;
    const result = await mlabs.callTool(tool, JSON.parse(argsJson));
    console.log(JSON.stringify(result, null, 2));
    const items = extractMlabsItems(result);
    console.log(`\nItens que o sync enxergaria (${items.length}):`);
    for (const i of items.slice(0, 10)) console.log(`- #${i.id} ${i.title}`);
    return;
  }
  const filter = (cmd || '').toLowerCase();
  const tools = await mlabs.listTools();
  const shown = tools.filter((t) => !filter || `${t.name} ${t.description}`.toLowerCase().includes(filter));
  for (const t of shown) {
    console.log(`\n## ${t.name}\n${t.description || ''}`);
    console.log('params:', JSON.stringify(t.inputSchema?.properties || {}));
  }
  console.log(`\n${shown.length} de ${tools.length} ferramentas`);
});
