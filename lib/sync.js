import { config } from './config.js';
import { withMlabs } from './mlabs.js';
import { tarefy, taskStatus } from './tarefy.js';
import { workflowInfo, descriptionOps } from './brief.js';
import { ruleFor, resolveClientContract } from './profiles.js';
import { deliverAttachments, captionFromComments, existingCaption, reopenTask, publicNumber, lastAdjustment } from './delivery.js';
import { marker, parseMarker, syncTag, extractMlabsItems, extractProfiles, matchClient, matchUser, pickResponsible, creatorName, designerName, normalize, friendlyTitle, fill } from './mapping.js';

const log = (...a) => console.log('[sync]', ...a);

// Demandas do mLabs (com o nome do perfil de cada uma).
// Recebe a sessão já aberta (session) para não abrir uma conexão nova a cada chamada.
async function loadMlabs(args = config.mlabs.listArgs, session) {
  const run = session ? (fn) => fn(session) : withMlabs;
  return run(async (mlabs) => {
    // Pagina até não vir demanda nova (no máximo 10 páginas).
    const items = [];
    const ids = new Set();
    for (let page = 1; page <= 10; page++) {
      const batch = extractMlabsItems(await mlabs.callTool(config.mlabs.listTool, { ...args, page }));
      const fresh = batch.filter((i) => !ids.has(i.id));
      fresh.forEach((i) => ids.add(i.id));
      items.push(...fresh);
      if (!fresh.length || (args.limit && batch.length < args.limit)) break;
    }
    const profiles = await mlabs
      .callTool('list_profiles', { limit: 100 })
      .then(extractProfiles)
      .catch((e) => {
        log('list_profiles falhou', e.message);
        return new Map();
      });
    for (const item of items) {
      item.profileName = item.profileId ? profiles.get(item.profileId) : undefined;
      item.friendly = friendlyTitle(item.title, item.profileName);
    }
    return items;
  });
}

// mLabs -> Tarefy: cria no Tarefy cada pendência do mLabs que ainda não tem tarefa.
export async function pollMlabs() {
  if (!config.mlabs.listTool) throw new Error('MLABS_TOOL_LIST não configurado');
  // Uma sessão do mLabs para a rodada inteira (menos chamadas, menos rate limit).
  return withMlabs((mlabs) => pollWith(mlabs));
}

// Data de criação da demanda (ou, sem ela, a data prevista de publicação, que nunca é anterior à criação).
const CREATED_KEYS = ['createdAt', 'created_at', 'creationDate', 'created', 'insertedAt', 'inserted_at'];
export function demandDate(raw) {
  for (const k of [...CREATED_KEYS, 'date', 'scheduledAt', 'scheduled_at']) {
    const t = raw?.[k] !== undefined ? Date.parse(raw[k]) : NaN;
    if (!Number.isNaN(t)) return { at: t, field: k };
  }
  return null;
}

// Só entram demandas a partir de MLABS_SINCE (padrão 01/12/2026). Sem data conhecida, entra.
export function isRecent(raw, since = process.env.MLABS_SINCE || '2026-12-01T00:00:00-03:00') {
  const d = demandDate(raw);
  const limit = Date.parse(since);
  return !d || Number.isNaN(limit) || d.at >= limit;
}

// Data de publicação do mLabs como data do Tarefy (AAAA-MM-DD no fuso de São Paulo).
export function dueDateOf(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

// Publicação já passou e a demanda está em aprovação/agendamento: não há trabalho de design, não vira tarefa.
const WORK_STATUSES = ['draft', 'waiting_for_content', 'waiting_adjustment'];
export function isStale(raw, now = Date.now()) {
  const t = Date.parse(raw?.date);
  return !Number.isNaN(t) && t < now - 24 * 3600 * 1000 && !WORK_STATUSES.includes(raw?.status);
}

async function pollWith(mlabs) {
  const all = await loadMlabs(config.mlabs.listArgs, mlabs);
  const items = all.filter((i) => isRecent(i.raw));
  const clients = await tarefy.listClients();
  const columnId = await tarefy.resolveColumnId(config.tarefy.projectId, config.tarefy.columnId);
  // Responsável = criador da demanda no mLabs; sem correspondência usa TAREFY_RESPONSIBLE_IDS.
  const users = await tarefy.listUsers().catch((e) => {
    log('listUsers falhou', e.message);
    return [];
  });

  // TAREFY_CLIENT_ID pode ser o ID ou o nome do cliente padrão (ex.: "WAVE | MARKETING").
  const rawDefault = config.tarefy.clientId;
  const defaultClient = !rawDefault
    ? null
    : /^\d+$/.test(String(rawDefault))
      ? { id: Number(rawDefault), name: `cliente ${rawDefault}` }
      : clients.find((c) => normalize(c.name) === normalize(rawDefault)) || null;
  if (rawDefault && !defaultClient) log('cliente padrão não encontrado:', rawDefault);

  // Contratos por cliente (cache da rodada).
  const contractsCache = new Map();
  const contractsOf = async (clientId) => {
    if (!contractsCache.has(clientId)) contractsCache.set(clientId, await tarefy.listContracts(clientId));
    return contractsCache.get(clientId);
  };
  // Prazo da rodada: para de trabalhar antes do limite da função; o resto fica para a próxima.
  const started = Date.now();
  const budgetMs = Number(process.env.SYNC_BUDGET_MS || 200000);
  const timeLeft = () => budgetMs - (Date.now() - started);

  const contractCache = new Map();
  const contractFor = async (clientId) => {
    if (!contractCache.has(clientId)) {
      const list = await tarefy.listContracts(clientId);
      const active = list.find((c) => c.active === true || c.active === 1 || c.active === 'active') || list[0];
      contractCache.set(clientId, active ? active.id : null);
    }
    return contractCache.get(clientId);
  };

  const createdNow = new Set();
  const dateFields = {};
  for (const i of all) {
    const f = demandDate(i.raw)?.field || 'nenhum';
    dateFields[f] = (dateFields[f] || 0) + 1;
  }
  const summary = { found: items.length, ignoredOld: all.length - items.length, dateFields, byStatus: {}, created: [], skipped: [], errors: [], pending: 0 };
  for (const i of items) summary.byStatus[i.raw?.status || '?'] = (summary.byStatus[i.raw?.status || '?'] || 0) + 1;
  // Limite por execução para não estourar o tempo da função nem o rate limit do Tarefy; o resto vai na próxima rodada.
  const maxCreates = Number(process.env.SYNC_MAX_CREATES || 8);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  for (const item of items) {
    if (summary.created.length >= maxCreates || timeLeft() < 30000) {
      summary.pending++;
      continue;
    }
    if (isStale(item.raw)) {
      summary.ignoredPast = (summary.ignoredPast || 0) + 1;
      continue;
    }
    try {
      // Já existe? Procura pelo título amigável ou pelo marcador antigo "[mLabs #id]".
      // Busca falhou (ex.: rate limit)? Não cria às cegas: tenta de novo na próxima rodada.
      let exists = createdNow.has(item.friendly);
      if (!exists) {
        try {
          exists = await tarefy.searchContains(item.title, item.friendly);
        } catch (e) {
          summary.errors.push({ task: item.friendly, error: `busca no Tarefy falhou, fica para a próxima rodada: ${e.message.slice(0, 120)}` });
          continue;
        }
        await sleep(150);
      }
      if (exists) {
        summary.skipped.push(item.friendly);
        continue;
      }

      // Cliente e contrato: regra do perfil (lib/profiles.js / PROFILE_MAP); sem regra, nome do perfil ou TAREFY_CLIENT_ID.
      const rule = ruleFor(item.profileName);
      const ruled = rule ? await resolveClientContract(rule, clients, contractsOf) : null;
      const matched = ruled?.client || (item.profileName ? matchClient(item.profileName, clients) : null);
      const clientId = matched?.id ?? defaultClient?.id;
      if (!clientId) {
        summary.errors.push({ task: item.friendly, error: 'nenhum cliente do Tarefy corresponde a este perfil (defina TAREFY_CLIENT_ID como padrão)' });
        continue;
      }
      const contractId = ruled?.contract?.id ?? (await contractFor(clientId));
      if (!contractId) {
        summary.errors.push({ task: item.friendly, clientId, error: 'cliente sem contrato no Tarefy' });
        continue;
      }


      // Detalhes da demanda (briefing, data, canais) para estruturar a tarefa.
      await sleep(400);
      const wf = await mlabs
        .callTool('get_workflow', { workflowId: item.id })
        .then((r) => r.structuredContent ?? JSON.parse((r.content || []).map((c) => c.text).join('') || '{}'))
        .catch((e) => {
          log('get_workflow falhou', item.id, e.message);
          return item.raw || {};
        });
      // Demanda criada antes de MLABS_SINCE (a lista só traz a data de publicação; a de criação vem aqui).
      if (!isRecent({ createdAt: wf?.createdAt })) {
        summary.ignoredOld++;
        continue;
      }
      const info = workflowInfo(wf, { profileName: item.profileName, title: item.title });

      // Responsável = designer da demanda (equipe de criação marcada como design); sem correspondência, o padrão.
      const creator = designerName(wf) || creatorName(item.raw);
      const user = pickResponsible(wf, users);
      const responsibleIds = user ? [user.id] : config.tarefy.responsibleIds;
      const responsible = user?.name ?? `padrão (${config.tarefy.responsibleIds.join(',')})`;
      const client = matched?.name ?? defaultClient?.name;
      if (config.dryRun) {
        summary.created.push({ task: item.friendly, client, creator, responsible, dryRun: true });
        continue;
      }
      const created = await tarefy.createTask({ title: item.friendly, descriptionOps: descriptionOps(info), clientId, contractId, columnId, responsibleIds, dueDate: dueDateOf(wf?.date ?? item.raw?.date) });
      const tarefyId = created?.id ?? created?.task?.id ?? created?.taskId;
      createdNow.add(item.friendly);
      log('criada', item.friendly, '->', tarefyId);
      summary.created.push({ task: item.friendly, tarefyId, client, responsible });
    } catch (err) {
      log('erro', item.friendly, err.message);
      summary.errors.push({ task: item.friendly, error: err.message });
    }
  }
  if (config.fixResponsibles) summary.fixResponsibles = await fixResponsibles(mlabs, items.filter((i) => summary.skipped.includes(i.friendly)), users, timeLeft);
  if (config.dryRun && config.showSchemas) {
    const tools = await mlabs.listTools().catch(() => []);
    summary.schemas = Object.fromEntries(tools.filter((t) => /upload_media|set_workflow_post_content|get_media_upload/.test(t.name)).map((t) => [t.name, { d: t.description, s: t.inputSchema }]));
  }
  if (config.backfillDue) summary.backfillDue = await backfillDueDates(items.filter((i) => summary.skipped.includes(i.friendly)), timeLeft);
  if (!config.dryRun) summary.returns = await syncReturns(mlabs, items, columnId).catch((e) => ({ error: e.message }));
  if (process.env.RECONCILE_CONTRACTS === 'true' && timeLeft() > 40000) {
    summary.reconcileContracts = await reconcileContracts(items.filter((i) => summary.skipped.includes(i.friendly)), clients, contractsOf, timeLeft).catch((e) => ({ error: e.message }));
  }
  if (process.env.RECONCILE_RESPONSIBLE === 'true') {
    summary.reconcile = await reconcileResponsibles(mlabs, items.filter((i) => summary.skipped.includes(i.friendly)), users);
  }
  return summary;
}

// Tira dos responsáveis quem a integração colocava por padrão (TAREFY_RESPONSIBLE_IDS, a Dora) e garante
// o responsável certo (Caique ou Chris, pela equipe da demanda). Acionado por ?fixresp=1.
async function fixResponsibles(mlabs, items, users, timeLeft = () => Infinity) {
  const out = { changed: [], ok: 0, skipped: [], errors: [] };
  const remove = new Set(config.tarefy.responsibleIds.map(Number));
  for (const item of items) {
    if (timeLeft() < 20000) {
      out.skipped.push(`${item.friendly}: sem tempo nesta rodada`);
      continue;
    }
    try {
      const taskId = await tarefy.findTaskId(item.title, item.friendly);
      if (!taskId) {
        out.skipped.push(`${item.friendly}: tarefa não encontrada`);
        continue;
      }
      const current = responsibleIds(await tarefy.getTask(taskId));
      const bad = [...current].filter((id) => remove.has(id));
      const allowedIds = new Set(allowedFirstNamesIds(users));
      const hasAllowed = [...current].some((id) => allowedIds.has(id));
      if (!bad.length && hasAllowed) {
        out.ok++;
        continue;
      }
      let target = null;
      if (!hasAllowed) {
        const wf = await mlabs.callTool('get_workflow', { workflowId: item.id }).then((r) => r.structuredContent ?? JSON.parse((r.content || []).map((c) => c.text).join('') || '{}'));
        target = pickResponsible(wf, users);
      }
      if (config.dryRun) {
        out.changed.push(`${item.friendly}: tira ${bad.join(',') || '-'}${target ? `, põe ${target.name}` : ''} (simulação)`);
        continue;
      }
      if (target && !current.has(Number(target.id))) await tarefy.addResponsible(taskId, target.id);
      for (const id of bad) await tarefy.removeResponsible(taskId, id);
      const after = responsibleIds(await tarefy.getTask(taskId));
      const still = [...after].filter((id) => remove.has(id));
      if (still.length) out.errors.push(`${item.friendly}: não saiu (${still.join(',')})`);
      else out.changed.push(`${item.friendly}${target ? ` -> ${target.name}` : ''}`);
      await new Promise((r) => setTimeout(r, 300));
    } catch (e) {
      out.errors.push(`${item.friendly}: ${e.message.slice(0, 150)}`);
    }
  }
  return out;
}
function allowedFirstNamesIds(users) {
  const first = (s) => normalize(String(s || '').trim().split(/\s+/)[0]);
  const allowed = (process.env.RESPONSIBLE_ALLOWED || 'caique,christian').split(',').map((x) => normalize(x.trim()));
  return users.filter((u) => allowed.includes(first(u.name))).map((u) => Number(u.id));
}

// Preenche a data desejada (due_date) das tarefas já criadas que estão sem data, com a publicação do mLabs.
// Acionado por ?backfill=1; só mexe em tarefa sem data.
async function backfillDueDates(items, timeLeft = () => Infinity) {
  const out = { set: [], had: 0, skipped: [], errors: [] };
  for (const item of items) {
    if (timeLeft() < 15000) {
      out.skipped.push(`${item.friendly}: sem tempo nesta rodada`);
      continue;
    }
    const due = dueDateOf(item.raw?.date);
    if (!due) continue;
    try {
      const taskId = await tarefy.findTaskId(item.title, item.friendly);
      if (!taskId) {
        out.skipped.push(`${item.friendly}: tarefa não encontrada`);
        continue;
      }
      const task = await tarefy.getTask(taskId);
      if (task?.due_date) {
        out.had++;
        continue;
      }
      if (config.dryRun) {
        out.set.push(`${item.friendly} -> ${due} (simulação)`);
        continue;
      }
      await tarefy.request('PATCH', `/v2/tasks/${taskId}`, { due_date: due });
      const after = await tarefy.getTask(taskId);
      if (after?.due_date) out.set.push(`${item.friendly} -> ${String(after.due_date).slice(0, 10)}`);
      else out.errors.push(`${item.friendly}: o Tarefy aceitou mas a data não mudou`);
      await new Promise((r) => setTimeout(r, 300));
    } catch (e) {
      out.errors.push(`${item.friendly}: ${e.message.slice(0, 150)}`);
    }
  }
  return out;
}

// USO TEMPORÁRIO (RECONCILE_CONTRACTS=true): corrige cliente e contrato das tarefas já criadas pela regra do perfil.
// Um lote por execução (muda a cada minuto) para caber no tempo da função.
async function reconcileContracts(items, clients, contractsOf, timeLeft = () => Infinity) {
  const size = 10;
  const withRule = items.filter((i) => ruleFor(i.profileName));
  const batches = Math.max(1, Math.ceil(withRule.length / size));
  const batch = Math.floor(Date.now() / 60000) % batches;
  const out = { batch: `${batch + 1}/${batches}`, changed: [], ok: [], skipped: [], errors: [] };
  for (const item of withRule.slice(batch * size, batch * size + size)) {
    if (timeLeft() < 15000) {
      out.skipped.push(`${item.friendly}: sem tempo nesta rodada`);
      continue;
    }
    try {
      const { client, contract } = await resolveClientContract(ruleFor(item.profileName), clients, contractsOf);
      if (!client || !contract) {
        out.skipped.push(`${item.friendly}: cliente/contrato da regra não encontrado no Tarefy`);
        continue;
      }
      const taskId = await tarefy.findTaskId(item.title, item.friendly);
      if (!taskId) {
        out.skipped.push(`${item.friendly}: tarefa não encontrada`);
        continue;
      }
      const task = await tarefy.getTask(taskId);
      if (Number(task?.contract_id) === Number(contract.id)) {
        out.ok.push(item.friendly);
        continue;
      }
      await tarefy.request('PATCH', `/v2/tasks/${taskId}`, { client_id: Number(client.id), contract_id: Number(contract.id) });
      const after = await tarefy.getTask(taskId);
      if (Number(after?.contract_id) === Number(contract.id)) out.changed.push(`${item.friendly} -> ${client.name} / ${contract.name}`);
      else out.errors.push(`${item.friendly}: o Tarefy aceitou mas o contrato não mudou (está ${after?.contract_id})`);
      await new Promise((r) => setTimeout(r, 300));
    } catch (e) {
      out.errors.push(`${item.friendly}: ${e.message.slice(0, 150)}`);
    }
  }
  return out;
}

// IDs de usuário que já são responsáveis na tarefa (procura em campos "responsible").
function responsibleIds(task) {
  const ids = new Set();
  const walk = (v, key = '', d = 0) => {
    if (d > 6 || v == null) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, key, d + 1));
    if (typeof v === 'object') {
      if (/responsib/i.test(key)) {
        const id = v.user_id ?? v.userId ?? v.user?.id ?? v.id;
        if (id !== undefined) ids.add(Number(id));
      }
      Object.entries(v).forEach(([k, x]) => walk(x, /responsib/i.test(key) ? key : k, d + 1));
    }
  };
  walk(task);
  return ids;
}

// USO TEMPORÁRIO (RECONCILE_RESPONSIBLE=true): corrige o responsável das tarefas já criadas para o designer da demanda.
// Processa um lote por execução (muda a cada minuto) para caber no tempo da função.
async function reconcileResponsibles(mlabs, items, users) {
  const size = 10;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const batches = Math.max(1, Math.ceil(items.length / size));
  const batch = Math.floor(Date.now() / 60000) % batches;
  const out = { batch: `${batch + 1}/${batches}`, changed: [], ok: [], skipped: [], errors: [] };
  const defaults = config.tarefy.responsibleIds.map(Number);

  for (const item of items.slice(batch * size, batch * size + size)) {
    try {
      const wf = await mlabs.callTool('get_workflow', { workflowId: item.id }).then((r) => r.structuredContent ?? JSON.parse((r.content || []).map((c) => c.text).join('') || '{}'));
      const designer = designerName(wf);
      const duser = designer ? matchUser(designer, users) : null;
      if (!duser) {
        out.skipped.push(`${item.friendly}: designer "${designer ?? '-'}" sem usuário no Tarefy`);
        continue;
      }
      const taskId = await tarefy.findTaskId(item.title, item.friendly);
      if (!taskId) {
        out.skipped.push(`${item.friendly}: tarefa não encontrada`);
        continue;
      }
      const current = responsibleIds(await tarefy.getTask(taskId));
      // Quem a integração tinha colocado automaticamente: o primeiro criador ou o padrão.
      const oldCreator = creatorName(item.raw) || creatorName(wf);
      const auto = new Set([...defaults, matchUser(oldCreator || '', users)?.id].filter(Boolean).map(Number));
      const toRemove = [...current].filter((id) => auto.has(id) && id !== Number(duser.id));
      if (current.has(Number(duser.id)) && !toRemove.length) {
        out.ok.push(item.friendly);
        continue;
      }
      if (!current.has(Number(duser.id))) await tarefy.addResponsible(taskId, duser.id);
      for (const id of toRemove) await tarefy.removeResponsible(taskId, id).catch(() => {});
      out.changed.push(`${item.friendly} -> ${duser.name}`);
      await sleep(300);
    } catch (e) {
      out.errors.push(`${item.friendly}: ${e.message.slice(0, 150)}`);
    }
  }
  return out;
}

// Tarefy -> mLabs: chamado pelo webhook TASK_UPDATED.
export async function handleTarefyUpdate(taskId, { retryDelays = [4000, 8000] } = {}) {
  let task = await tarefy.getTask(taskId);
  const raw = JSON.stringify(task ?? '');

  // Identifica a demanda: marcador antigo no título, ou título amigável igual ao de uma demanda aberta.
  let mlabsId = parseMarker(raw);
  if (!mlabsId) {
    const statuses = ['waiting_for_content', 'waiting_adjustment', 'waiting_internal_approve', 'waiting_external_approve'];
    const items = await loadMlabs({ status: statuses, limit: 100 });
    const hit = items.find((i) => raw.includes(JSON.stringify(i.friendly).slice(1, -1)));
    mlabsId = hit?.id;
  }
  if (!mlabsId) return { ignored: true, reason: 'tarefa não corresponde a nenhuma demanda do mLabs' };

  // O Tarefy dispara o webhook no clique, às vezes antes de gravar a tarefa como finalizada:
  // se o status ainda não pede ação, lê de novo depois de alguns segundos.
  let status = taskStatus(task);
  for (const ms of retryDelays) {
    if (status !== undefined && config.statusActions[status]) break;
    await new Promise((r) => setTimeout(r, ms));
    task = await tarefy.getTask(taskId);
    status = taskStatus(task);
  }
  const action = status !== undefined ? config.statusActions[status] : undefined;
  if (!action) return { mlabsId, status, action: null };

  const tag = syncTag(status);
  // Comentários usam o ID interno numérico da tarefa.
  const internalId = Number(task?.id ?? task?.task?.id ?? taskId);
  // Só conta o que veio depois do último pedido de ajuste (cada rodada de ajuste é uma nova entrega).
  const comments = await tarefy.listComments(internalId).catch(() => []);
  const done = sinceLastAdjustment(comments).some((t) => t.includes(tag));
  // Legenda escrita na tarefa (comentário "Legenda: ...").
  const caption = captionFromComments(commentTexts(comments).filter((t) => !t.includes('[sync:')));
  if (done) return { mlabsId, status, action: action.tool, skipped: 'já sincronizado' };
  // Webhook repetido logo após salvar sem legenda: não repete o envio nem a nota.
  const recentHold = (Array.isArray(comments) ? comments : []).some((c) => {
    const t = String(c?.content ?? c?.text ?? c?.message ?? '');
    const at = Date.parse(c?.created_at ?? c?.createdAt ?? c?.date ?? '');
    return t.includes('[sync:sem-legenda]') && !Number.isNaN(at) && Date.now() - at < 120000;
  });
  if (recentHold && !caption) return { mlabsId, status, action: action.tool, skipped: 'já salvo sem legenda agora há pouco' };

  const args = fill(action.args || {}, { mlabsId, tarefyId: taskId, status });
  if (config.dryRun) {
    log('DRY_RUN chamaria', action.tool, args);
    return { mlabsId, status, action: action.tool, args, dryRun: true };
  }

  // Ao enviar para aprovação, leva junto os anexos da tarefa para a demanda do mLabs.
  let delivered = { files: 0 };
  let held = false; // arte salva, mas sem legenda: não vai para aprovação
  try {
    await withMlabs(async (mlabs) => {
      if (action.tool === 'send_workflow_to_approval') {
        const wf = await mlabs
          .callTool('get_workflow', { workflowId: mlabsId })
          .then((r) => r.structuredContent ?? JSON.parse((r.content || []).map((c) => c.text).join('') || '{}'))
          .catch(() => ({}));
        // Webhook repetido: se a demanda já saiu de Conteúdo/Ajustes, já foi entregue.
        if (wf?.status && !['draft', 'waiting_for_content', 'waiting_adjustment'].includes(wf.status)) {
          delivered = { skipped: true };
          return;
        }
        const channels = [...new Set((wf?.captions || []).map((c) => c.channelSourceKey).filter(Boolean))];
        try {
          delivered = await deliverAttachments(mlabs, internalId, mlabsId, wf, { caption });
        } catch (e) {
          throw new Error(`${e.message} (canais da demanda: ${channels.join(', ') || 'não informados'}; Reels e Stories em vídeo aceitam só vídeo)`);
        }
        // Sem legenda (nem na tarefa nem no mLabs): a arte fica salva e a demanda espera o redator.
        if (process.env.REQUIRE_CAPTION !== 'false' && !caption && !existingCaption(wf)) {
          held = true;
          return;
        }
      }
      if (delivered.skipped) return;
      await mlabs.callTool(action.tool, args);
    });
  } catch (err) {
    // Webhook duplicado: outra execução já mandou para aprovação enquanto esta rodava. Não é erro.
    const nowStatus = await withMlabs((mlabs) =>
      mlabs
        .callTool('get_workflow', { workflowId: mlabsId })
        .then((r) => (r.structuredContent ?? JSON.parse((r.content || []).map((c) => c.text).join('') || '{}'))?.status)
        .catch(() => undefined),
    ).catch(() => undefined);
    if (nowStatus && !['draft', 'waiting_for_content', 'waiting_adjustment'].includes(nowStatus)) {
      log('erro ignorado: demanda já saiu de Conteúdo/Ajustes (webhook repetido)', mlabsId, nowStatus);
      return { mlabsId, status, action: action.tool, skipped: 'webhook repetido; outra execução já entregou' };
    }
    // Não envia sem a arte: registra o motivo na tarefa e responde 200 para o Tarefy não repetir em loop.
    log('falhou', mlabsId, err.message);
    await tarefy
      .addComment(internalId, `<p>[sync:erro] Não foi possível enviar para o mLabs: ${escapeHtml(err.message).slice(0, 400)}. Reabra e finalize de novo depois de corrigir.</p>`, false)
      .catch(() => {});
    return { mlabsId, status, action: action.tool, error: err.message };
  }
  if (delivered.skipped) return { mlabsId, status, action: action.tool, skipped: 'demanda já tinha saído de Conteúdo/Ajustes no mLabs' };
  const files = (delivered.files ? ` com ${delivered.files} arquivo(s): ${delivered.names.map(escapeHtml).join(', ')}` : ' (sem anexos na tarefa)') + (delivered.cover ? ` e capa do vídeo: ${escapeHtml(delivered.cover)}` : '');
  if (held) {
    await tarefy.addComment(
      internalId,
      `<p>[sync:sem-legenda] Arte salva na demanda do mLabs${files}, mas ela NÃO foi para aprovação porque ainda não tem legenda.</p>` +
        `<p>Para enviar: comente nesta tarefa começando com "Legenda:" seguido do texto e finalize de novo (reabra antes, se precisar). Ou escreva a legenda direto no mLabs e envie para aprovação por lá.</p>`,
      false,
    );
    log('arte salva sem legenda', mlabsId, 'arquivos', delivered.files);
    return { mlabsId, status, action: action.tool, held: 'sem legenda', files: delivered.files };
  }
  const withCaption = caption ? ' Legenda do Tarefy aplicada.' : '';
  await tarefy.addComment(internalId, `<p>${tag} ${action.label || `Atualizado no mLabs (${action.tool})`}${action.tool === 'send_workflow_to_approval' ? files : ''}.${withCaption}</p>`, false);
  log('mLabs', action.tool, mlabsId, 'status', status, 'arquivos', delivered.files);
  return { mlabsId, status, action: action.tool, done: true, files: delivered.files };
}

const escapeHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Textos dos comentários em ordem, a partir do último pedido de ajuste registrado pela integração.
function commentTexts(comments) {
  const list = (Array.isArray(comments) ? comments : []).slice();
  const when = (c) => Date.parse(c?.created_at ?? c?.createdAt ?? c?.date ?? '') || Number(c?.id) || 0;
  list.sort((a, b) => when(a) - when(b));
  return list.map((c) => String(c?.content ?? c?.text ?? c?.message ?? ''));
}
function sinceLastAdjustment(comments) {
  const texts = commentTexts(comments);
  let last = -1;
  texts.forEach((t, i) => {
    if (t.includes('[sync:ajuste')) last = i;
  });
  return texts.slice(last + 1);
}

// mLabs -> Tarefy depois da entrega: pedido de ajuste reabre a tarefa; aprovação fica registrada.
async function syncReturns(mlabs, items, columnId) {
  const out = { reopened: [], noted: [], approved: [], errors: [] };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const approvedStatuses = ['waiting_for_schedule', 'approved_and_schedule'];
  for (const item of items) {
    const st = item.raw?.status;
    if (st !== 'waiting_adjustment' && !approvedStatuses.includes(st)) continue;
    try {
      const taskId = await tarefy.findTaskId(item.title, item.friendly);
      if (!taskId) continue;
      const comments = await tarefy.listComments(taskId).catch(() => []);
      const texts = commentTexts(comments);
      if (st === 'waiting_adjustment') {
        const adj = await lastAdjustment(mlabs, item.id);
        const tag = `[sync:ajuste-${adj.id || 'sem-id'}]`;
        // Primeira versão gravava "[sync:ajuste-sem-id]"; vale como o primeiro pedido.
        if (texts.some((t) => t.includes(tag)) || (adj.count <= 1 && texts.some((t) => t.includes('[sync:ajuste-sem-id]')))) continue;
        const task = await tarefy.getTask(taskId);
        const finished = String(taskStatus(task)) === '1';
        let reopened = { reopened: false };
        if (finished) {
          reopened = await reopenTask(taskId, publicNumber(task));
          if (reopened.reopened && columnId) {
            const pub = publicNumber(task);
            if (!pub) log('sem número público no detalhe da tarefa; campos:', Object.keys(task || {}).join(','));
            await tarefy.moveTask(pub ?? taskId, columnId).catch((e) => log('não moveu para a coluna', e.message.slice(0, 120)));
          }
        }
        const who = adj.by ? ` por ${escapeHtml(adj.by)}` : '';
        const what = adj.text ? `: "${escapeHtml(adj.text).slice(0, 1500)}"` : '. Veja o pedido no mLabs.';
        const note = finished && !reopened.reopened ? ' (não consegui reabrir a tarefa automaticamente; reabra para continuar)' : '';
        await tarefy.addComment(taskId, `<p>${tag} Ajuste pedido no mLabs${who}${what}${note}</p>`, false);
        (reopened.reopened ? out.reopened : out.noted).push(item.friendly);
      } else {
        // Aprovação: registra uma vez por rodada de entrega.
        if (sinceLastAdjustment(comments).some((t) => t.includes('[sync:aprovado]'))) continue;
        if (!texts.some((t) => t.includes('[sync:status-1]'))) continue; // só para tarefas entregues pela integração
        await tarefy.addComment(taskId, `<p>[sync:aprovado] Aprovado no mLabs.</p>`, false);
        out.approved.push(item.friendly);
      }
      await sleep(300);
    } catch (e) {
      out.errors.push(`${item.friendly}: ${e.message.slice(0, 150)}`);
    }
  }
  return out;
}
