import { config } from './config.js';

// Cliente da API do Tarefy autenticado pelo token de API (Configurações > Tokens de API).
// Os caminhos seguem a API usada pelo próprio app (nodeapi). Rode `npm run tarefy:options`
// para conferir que o token tem acesso antes de ligar o sync.

async function request(method, path, body) {
  if (!config.tarefy.token) throw new Error('TAREFY_API_TOKEN não configurado');
  const res = await fetch(`${config.tarefy.apiUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.tarefy.token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    throw new Error(`Tarefy ${method} ${path} -> ${res.status}: ${typeof data === 'string' ? data.slice(0, 300) : JSON.stringify(data).slice(0, 300)}`);
  }
  return data;
}

const unwrap = (d) => (d && typeof d === 'object' && 'data' in d ? d.data : d);

export const tarefy = {
  request,

  creationOptions: async () => unwrap(await request('GET', '/v2/tasks/creation-options')),
  teamOptions: async () => unwrap(await request('GET', '/v2/teams/task-creation-options')),

  async searchTasks(term) {
    const data = unwrap(await request('GET', `/v2/tasks/search?term=${encodeURIComponent(term)}`));
    if (Array.isArray(data)) return data;
    return data?.tasks || data?.items || data?.results || [];
  },

  async getTask(id) {
    const data = unwrap(await request('GET', `/v2/tasks/${encodeURIComponent(id)}`));
    return data?.task || data;
  },

  async createTask({ title, description }) {
    const t = config.tarefy;
    // A API valida os IDs como número.
    const num = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v));
    const body = {
      title,
      project_id: num(t.projectId),
      column_id: num(t.columnId),
      task_responsible: t.responsibleIds.map((user) => ({ user: num(user) })),
      initialDescription: { ops: [{ insert: `${description || ''}\n` }] },
    };
    if (t.typeId) body.type_id = num(t.typeId);
    if (t.clientId) body.client_id = num(t.clientId);
    return unwrap(await request('POST', '/v2/tasks', body));
  },

  async listComments(taskId) {
    const [internal, client] = await Promise.all([
      request('GET', `/v2/comments/${encodeURIComponent(taskId)}?type=internal`),
      request('GET', `/v2/comments/${encodeURIComponent(taskId)}?type=client`),
    ]);
    const toList = (d) => {
      const u = unwrap(d);
      return Array.isArray(u) ? u : u?.comments || [];
    };
    return [...toList(internal), ...toList(client)];
  },

  addComment: async (taskId, html, client = false) =>
    unwrap(await request('POST', '/v2/comments', { taskId, content: html, client })),
};

export function taskStatus(task) {
  const s = task?.status ?? task?.task_status ?? task?.statusId;
  return s === undefined || s === null ? undefined : String(s);
}

export function taskTitle(task) {
  return task?.title || task?.name || '';
}
