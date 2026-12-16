import { config } from './config.js';
import { withMlabs } from './mlabs.js';
import { tarefy, taskStatus, taskTitle } from './tarefy.js';
import { marker, parseMarker, syncTag, extractMlabsItems, extractProfiles, matchClient, normalize, fill } from './mapping.js';

const log = (...a) => console.log('[sync]', ...a);

// mLabs -> Tarefy: cria no Tarefy cada pendência do mLabs que ainda não tem tarefa.
export async function pollMlabs() {
  if (!config.mlabs.listTool) throw new Error('MLABS_TOOL_LIST não configurado (rode npm run discover)');

  const { items, profiles } = await withMlabs(async (mlabs) => {
    const items = extractMlabsItems(await mlabs.callTool(config.mlabs.listTool, config.mlabs.listArgs));
    const profiles = await mlabs
      .callTool('list_profiles', {})
      .then(extractProfiles)
      .catch((e) => {
        log('list_profiles falhou', e.message);
        return new Map();
      });
    return { items, profiles };
  });

  const clients = await tarefy.listClients();
  // TAREFY_CLIENT_ID pode ser o ID ou o nome do cliente padrão (ex.: "WAVE | MARKETING").
  const rawDefault = config.tarefy.clientId;
  const defaultClient = !rawDefault
    ? null
    : /^\d+$/.test(String(rawDefault))
      ? { id: Number(rawDefault), name: `cliente ${rawDefault}` }
      : clients.find((c) => normalize(c.name) === normalize(rawDefault)) || null;
  if (rawDefault && !defaultClient) log('cliente padrão não encontrado:', rawDefault);
  const contractCache = new Map();
  const contractFor = async (clientId) => {
    if (!contractCache.has(clientId)) {
      const list = await tarefy.listContracts(clientId);
      const active = list.find((c) => c.active === true || c.active === 1 || c.active === 'active') || list[0];
      contractCache.set(clientId, active ? active.id : null);
    }
    return contractCache.get(clientId);
  };

  // Tarefas já criadas pelo sync no projeto. Se a listagem falhar, não cria nada (evita duplicar).
  const existingTitles = await tarefy.projectTaskTitles(config.tarefy.projectId).catch(() => new Set());
  const already = (tag) => [...existingTitles].some((t) => t.includes(tag));

  const summary = { found: items.length, existing: existingTitles.size, created: [], skipped: [], errors: [] };

  for (const item of items) {
    const tag = marker(item.id);
    try {
      // A busca do Tarefy não acha o marcador inteiro, mas acha pelo título da demanda.
      // Busca pelo título e confere o marcador nos resultados.
      // Busca pelo título e, de reserva, pelo trecho final do ID (mais curto que o marcador inteiro).
      const shortId = item.id.split('.').pop();
      const exists =
        already(tag) ||
        (await tarefy.searchContains(item.title, tag).catch(() => false)) ||
        (await tarefy.searchContains(shortId, tag).catch(() => false));
      if (exists) {
        summary.skipped.push(item.id);
        continue;
      }

      // Cliente do Tarefy pelo nome do perfil do mLabs; sem correspondência usa TAREFY_CLIENT_ID.
      const profileName = item.profileId ? profiles.get(item.profileId) : undefined;
      const matched = profileName ? matchClient(profileName, clients) : null;
      const clientId = matched?.id ?? defaultClient?.id;
      if (!clientId) {
        summary.errors.push({ mlabsId: item.id, profile: profileName || item.profileId, error: 'nenhum cliente do Tarefy corresponde a este perfil (defina TAREFY_CLIENT_ID como padrão)' });
        continue;
      }
      const contractId = await contractFor(clientId);
      if (!contractId) {
        summary.errors.push({ mlabsId: item.id, profile: profileName, clientId, error: 'cliente sem contrato no Tarefy' });
        continue;
      }

      const title = `${tag} ${item.title}`.slice(0, 250);
      const description = [profileName && `Perfil no mLabs: ${profileName}`, item.description].filter(Boolean).join('\n\n');
      if (config.dryRun) {
        log('DRY_RUN criaria:', title);
        summary.created.push({ mlabsId: item.id, profile: profileName, client: matched?.name ?? defaultClient?.name, dryRun: true });
        continue;
      }
      const created = await tarefy.createTask({ title, description, clientId, contractId });
      const tarefyId = created?.id ?? created?.task?.id ?? created?.taskId;
      existingTitles.add(title);
      log('criada', tag, '->', tarefyId);
      summary.created.push({ mlabsId: item.id, tarefyId, profile: profileName, client: matched?.name ?? defaultClient?.name });
    } catch (err) {
      log('erro', tag, err.message);
      summary.errors.push({ mlabsId: item.id, error: err.message });
    }
  }
  return summary;
}

// Tarefy -> mLabs: chamado pelo webhook TASK_UPDATED.
export async function handleTarefyUpdate(taskId) {
  const task = await tarefy.getTask(taskId);
  const mlabsId = parseMarker(taskTitle(task));
  if (!mlabsId) return { ignored: true, reason: 'tarefa não veio do mLabs' };

  const status = taskStatus(task);
  const action = status !== undefined ? config.statusActions[status] : undefined;
  if (!action) return { mlabsId, status, action: null };

  const tag = syncTag(status);
  const comments = await tarefy.listComments(taskId);
  const already = comments.some((c) => String(c?.content || c?.text || '').includes(tag));
  if (already) return { mlabsId, status, action: action.tool, skipped: 'já sincronizado' };

  const args = fill(action.args || {}, { mlabsId, tarefyId: taskId, status });
  if (config.dryRun) {
    log('DRY_RUN chamaria', action.tool, args);
    return { mlabsId, status, action: action.tool, args, dryRun: true };
  }

  await withMlabs((mlabs) => mlabs.callTool(action.tool, args));
  await tarefy.addComment(taskId, `<p>${tag} ${action.label || `Atualizado no mLabs (${action.tool})`}</p>`, false);
  log('mLabs', action.tool, mlabsId, 'status', status);
  return { mlabsId, status, action: action.tool, done: true };
}
