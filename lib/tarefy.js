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

// Título comparável: sem acento/caixa/espaços repetidos.
const normTitle = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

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

  // Títulos de todas as tarefas do projeto (usado para não duplicar).
  // A busca textual do Tarefy não encontra o marcador, então a conferência é feita aqui.
  async projectTaskTitles(projectId) {
    const data = await request('GET', `/v2/tasks/project/${encodeURIComponent(projectId)}`);
    const titles = new Set();
    const walk = (v, depth = 0) => {
      if (depth > 8 || v == null) return;
      if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
      if (typeof v === 'object') {
        const t = v.title ?? v.name;
        if (typeof t === 'string' && t.includes('[mLabs #')) titles.add(t);
        Object.values(v).forEach((x) => walk(x, depth + 1));
      }
    };
    walk(data);
    return titles;
  },

  // true se alguma tarefa encontrada pela busca do termo contém o marcador, em qualquer campo.
  // Procura tarefas pelo título. A busca do Tarefy se perde com "|", ":" e "?" no termo,
  // então tenta o título inteiro, o título limpo e as primeiras palavras, e compara normalizado.
  async searchTitles(term) {
    const clean = String(term).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
    const words = clean.split(' ').filter((w) => w.length > 2).slice(0, 4).join(' ');
    const queries = [...new Set([String(term), clean, words].filter((q) => q && q.length > 2))];
    const out = [];
    let ok = 0;
    let lastError;
    for (const q of queries) {
      for (const path of [`/v2/search?q=${encodeURIComponent(q)}&limit=30`, `/v2/tasks/search?term=${encodeURIComponent(q)}`]) {
        const data = await request('GET', path).catch((e) => ((lastError = e), null));
        if (data === null) continue;
        ok++;
        const walk = (v, d = 0) => {
          if (d > 6 || v == null || typeof v !== 'object') return;
          if (!Array.isArray(v)) {
            const title = v.title ?? v.name ?? v.titulo;
            const id = v.id ?? v.task_id ?? v.taskId;
            if (typeof title === 'string' && id !== undefined && /^\d+$/.test(String(id))) out.push({ id: Number(id), title });
          }
          Object.values(v).forEach((x) => walk(x, d + 1));
        };
        walk(data);
      }
      if (out.length) break;
    }
    if (!ok) throw lastError;
    return out;
  },

  async searchContains(term, needle) {
    const n = normTitle(needle);
    return (await this.searchTitles(term)).some((t) => normTitle(t.title).includes(n));
  },

  // ID interno da tarefa cujo título contém needle (null se não achar).
  async findTaskId(term, needle) {
    const n = normTitle(needle);
    return (await this.searchTitles(term)).find((t) => normTitle(t.title).includes(n))?.id ?? null;
  },

  async getTask(id) {
    const data = unwrap(await request('GET', `/v2/tasks/${encodeURIComponent(id)}`));
    return data?.task || data;
  },

  // TAREFY_COLUMN_ID pode ser o ID ou o começo do nome da coluna (ex.: "mLabs").
  async resolveColumnId(projectId, value) {
    if (!value || /^\d+$/.test(String(value))) return value;
    const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const opts = await this.creationOptions();
    const project = (opts?.projects || []).find((p) => String(p.id) === String(projectId));
    const col = (project?.boardlists || []).find((c) => norm(c.name || c.title).startsWith(norm(value)));
    if (!col) throw new Error(`coluna "${value}" não encontrada no projeto ${projectId}`);
    return col.id;
  },

  // Usuários ativos [{id, name}] (mesma lista que o app usa ao escolher responsáveis).
  // Tenta alguns endpoints (o token de API não tem acesso a todos) e usa o primeiro com dados.
  async listUsers() {
    const paths = ['/users/active', '/v2/users/active', '/v2/users?active=true', '/v2/users', '/v2/tasks/creation-options?scope=users', '/v2/teams/task-creation-options'];
    const collect = (v, out, depth = 0) => {
      if (depth > 6 || v == null) return;
      if (Array.isArray(v)) return v.forEach((x) => collect(x, out, depth + 1));
      if (typeof v === 'object') {
        const id = v.id ?? v.user_id ?? v.userId;
        const name = v.name ?? v.full_name ?? v.fullName ?? v.nome;
        if (id !== undefined && typeof name === 'string' && (v.email || v.avatar || v.photo || v.user_id || v.full_name || v.nickname)) out.push({ id, name });
        Object.values(v).forEach((x) => collect(x, out, depth + 1));
      }
    };
    for (const p of paths) {
      const data = await request('GET', p).catch(() => null);
      if (!data) continue;
      const out = [];
      collect(data, out);
      const uniq = [...new Map(out.map((u) => [String(u.id), u])).values()];
      if (uniq.length) {
        this.usersSource = p;
        return uniq;
      }
    }
    return [];
  },

  addResponsible: async (taskId, userId) =>
    unwrap(await request('POST', `/v2/tasks/${encodeURIComponent(taskId)}/responsibles`, { user_id: Number(userId) })),
  removeResponsible: async (taskId, userId) =>
    unwrap(await request('DELETE', `/v2/tasks/${encodeURIComponent(taskId)}/responsibles/${encodeURIComponent(userId)}`)),

  moveTask: async (taskId, columnId) =>
    unwrap(await request('PATCH', `/v2/tasks/${encodeURIComponent(taskId)}/move`, { target_column_id: Number(columnId), insert_at: 'top' })),

  // Clientes ativos [{id, name}] e contratos de um cliente, como o próprio app consulta.
  async listClients() {
    const d = unwrap(await request('GET', '/v2/clients?active_only=true&with_permissions=true&format=list&include_stats=false'));
    const arr = Array.isArray(d) ? d : d?.clients || d?.items || d?.data || [];
    return arr
      .map((c) => ({ id: c.id ?? c.value, name: c.name ?? c.fantasy_name ?? c.label ?? c.title ?? '' }))
      .filter((c) => c.id !== undefined);
  },

  async listContracts(clientId) {
    const d = unwrap(await request('GET', `/v2/contracts/simple?clientId=${encodeURIComponent(clientId)}`));
    const arr = Array.isArray(d) ? d : d?.contracts || d?.items || d?.data || [];
    const nameOf = (c) => c.name ?? c.nome ?? c.title ?? c.titulo ?? c.label ?? c.contract_name ?? c.contractName ?? c.description ?? c.descricao ?? '';
    const out = arr.map((c) => ({ id: c.id ?? c.value ?? c.contract_id, name: String(nameOf(c) || ''), active: c.active ?? c.ativo ?? c.status }));
    if (arr.length && out.every((c) => !c.name)) console.log('[tarefy] contratos sem nome; campos:', Object.keys(arr[0]).join(','), '| exemplo:', JSON.stringify(arr[0]).slice(0, 400));
    return out;
  },

  async createTask({ title, description, descriptionOps, clientId, contractId, columnId, responsibleIds, dueDate }) {
    const t = config.tarefy;
    // A API valida os IDs como número.
    const num = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v));
    const body = {
      title,
      project_id: num(t.projectId),
      column_id: num(columnId ?? t.columnId),
      task_responsible: (responsibleIds?.length ? responsibleIds : t.responsibleIds).map((user) => ({ user: num(user) })),
      initialDescription: { format: 'quill-delta-v1', ops: descriptionOps?.length ? descriptionOps : [{ insert: `${description || ''}\n` }] },
    };
    if (t.typeId) body.type_id = num(t.typeId);
    const client = clientId ?? t.clientId;
    if (client) body.client_id = num(client);
    if (contractId) body.contract_id = num(contractId);
    if (dueDate) body.due_date = dueDate;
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
