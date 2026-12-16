import { config } from './config.js';
import { withMlabs } from './mlabs.js';
import { tarefy, taskStatus, taskTitle } from './tarefy.js';
import { marker, parseMarker, syncTag, extractMlabsItems, fill } from './mapping.js';

const log = (...a) => console.log('[sync]', ...a);

// mLabs -> Tarefy: cria no Tarefy cada pendência do mLabs que ainda não tem tarefa.
export async function pollMlabs() {
  if (!config.mlabs.listTool) throw new Error('MLABS_TOOL_LIST não configurado (rode npm run discover)');

  const items = await withMlabs(async (mlabs) =>
    extractMlabsItems(await mlabs.callTool(config.mlabs.listTool, config.mlabs.listArgs)),
  );

  const summary = { found: items.length, created: [], skipped: [], errors: [] };

  for (const item of items) {
    const tag = marker(item.id);
    try {
      const existing = await tarefy.searchTasks(tag);
      if (existing.some((t) => taskTitle(t).includes(tag))) {
        summary.skipped.push(item.id);
        continue;
      }
      const title = `${tag} ${item.title}`.slice(0, 250);
      if (config.dryRun) {
        log('DRY_RUN criaria:', title);
        summary.created.push({ mlabsId: item.id, dryRun: true });
        continue;
      }
      const created = await tarefy.createTask({ title, description: item.description });
      const tarefyId = created?.id ?? created?.task?.id ?? created?.taskId;
      log('criada', tag, '->', tarefyId);
      summary.created.push({ mlabsId: item.id, tarefyId });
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
