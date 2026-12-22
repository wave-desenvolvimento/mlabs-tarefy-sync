// Tudo que depende do formato dos dados do mLabs fica aqui.
// Depois de rodar `npm run discover`, ajuste extractMlabsItems ao formato real.

// O vínculo entre as ferramentas fica no título da tarefa do Tarefy: "[mLabs #123] Título".
// Assim o serviço não precisa de banco.
export const marker = (mlabsId) => `[mLabs #${mlabsId}]`;

export function parseMarker(title = '') {
  const m = String(title).match(/\[mLabs #([^\]\s]+)\]/);
  return m ? m[1] : null;
}

// Título que aparece no Tarefy: "Nome da demanda · Perfil do mLabs".
// O vínculo com a demanda é reconhecido por esse título (e pelo marcador antigo, se existir).
export const friendlyTitle = (title, profileName) =>
  (profileName ? `${title} · ${profileName}` : String(title)).slice(0, 250);

// Marcador de idempotência gravado como comentário interno quando uma ação já foi feita.
export const syncTag = (status) => `[sync:status-${status}]`;

function resultPayload(result) {
  if (result?.structuredContent) return result.structuredContent;
  const text = (result?.content || [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('\n');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function firstArrayOfObjects(value, depth = 0) {
  if (depth > 5 || value == null) return null;
  if (Array.isArray(value)) {
    if (value.length === 0 || typeof value[0] === 'object') return value;
    return null;
  }
  if (typeof value === 'object') {
    for (const v of Object.values(value)) {
      const found = firstArrayOfObjects(v, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

const pick = (obj, keys) => keys.map((k) => obj?.[k]).find((v) => v !== undefined && v !== null && v !== '');

// Junta todos os arrays de objetos com id (list_workflows devolve as demandas agrupadas por status).
function allItemArrays(value, out = [], depth = 0) {
  if (depth > 6 || value == null) return out;
  if (Array.isArray(value)) {
    if (value.some((v) => v && typeof v === 'object' && !Array.isArray(v) && pick(v, ['id', 'task_id', 'taskId', 'uuid', 'post_id', 'postId']) !== undefined && pick(v, ['title', 'name', 'subject', 'caption', 'text']) !== undefined)) {
      out.push(value);
      return out;
    }
    value.forEach((v) => allItemArrays(v, out, depth + 1));
    return out;
  }
  if (typeof value === 'object') Object.values(value).forEach((v) => allItemArrays(v, out, depth + 1));
  return out;
}

export function extractMlabsItems(result) {
  const payload = resultPayload(result);
  const groups = allItemArrays(payload);
  const arr = groups.length ? groups.flat() : firstArrayOfObjects(payload) || [];
  const seen = new Set();
  return arr
    .filter((item) => {
      const id = pick(item, ['id', 'task_id', 'taskId', 'uuid', 'post_id', 'postId']);
      if (id === undefined || seen.has(String(id))) return false;
      seen.add(String(id));
      return true;
    })
    .map((item) => {
      const id = pick(item, ['id', 'task_id', 'taskId', 'uuid', 'post_id', 'postId']);
      if (id === undefined) return null;
      const caption = pick(item, ['caption', 'text', 'message']);
      return {
        id: String(id),
        title: String(pick(item, ['title', 'name', 'subject']) || (caption ? String(caption).slice(0, 80) : 'Tarefa do mLabs')),
        description: [
          pick(item, ['description', 'details', 'comment', 'feedback']),
          caption,
          pick(item, ['profile', 'profile_name', 'client', 'client_name']) && `Perfil: ${pick(item, ['profile', 'profile_name', 'client', 'client_name'])}`,
          pick(item, ['scheduled_at', 'scheduledAt', 'due_date', 'date']) && `Data: ${pick(item, ['scheduled_at', 'scheduledAt', 'due_date', 'date'])}`,
          pick(item, ['url', 'link', 'approval_link', 'approvalLink', 'permalink']) && `Link: ${pick(item, ['url', 'link', 'approval_link', 'approvalLink', 'permalink'])}`,
        ]
          .filter(Boolean)
          .join('\n\n'),
        profileId: Array.isArray(item.profileIds) && item.profileIds.length ? String(item.profileIds[0]) : undefined,
        raw: item,
      };
    })
    .filter(Boolean);
}

// Nome do criador (designer) da demanda no mLabs, vindo de collaborators[type=creator].
export function creatorName(raw) {
  const c = (raw?.collaborators || []).find((x) => x?.type === 'creator');
  return c?.name || null;
}

// Designer da demanda: na equipe de criação (type creator), quem está marcado como design.
// Sem ninguém marcado, usa o primeiro criador. O detalhe com a marcação vem do get_workflow.
export function designerName(raw) {
  const creators = (raw?.collaborators || []).filter((x) => x?.type === 'creator' && x?.name);
  const designer = creators.find((x) => x.design === true);
  return (designer || creators[0])?.name || null;
}

// Usuário do Tarefy pelo nome do criador no mLabs: nome igual, primeiro nome igual
// ou nome do Tarefy começando pelo nome do mLabs. Só aceita se houver um único candidato.
export function matchUser(name, users) {
  const n = normalize(name);
  if (n.length < 2) return null;
  const first = (s) => normalize(String(s).trim().split(/\s+/)[0]);
  const exact = users.filter((u) => normalize(u.name) === n);
  if (exact.length === 1) return exact[0];
  const byFirst = users.filter((u) => first(u.name) === first(name));
  if (byFirst.length === 1) return byFirst[0];
  const prefix = users.filter((u) => normalize(u.name).startsWith(n));
  return prefix.length === 1 ? prefix[0] : null;
}

// Lista de perfis do mLabs (resposta de list_profiles) -> Map(id -> nome).
export function extractProfiles(result) {
  const arr = firstArrayOfObjects(resultPayload(result)) || [];
  const map = new Map();
  for (const p of arr) {
    const id = pick(p, ['id', 'profileId', 'profile_id']);
    const name = pick(p, ['name', 'title', 'profileName', 'username', 'label']);
    if (id !== undefined && name) map.set(String(id), String(name));
  }
  return map;
}

export const normalize = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

// Acha o cliente do Tarefy cujo nome bate com o nome do perfil do mLabs.
// Primeiro igualdade, depois um contido no outro (mínimo de 3 letras), preferindo o nome mais longo.
export function matchClient(profileName, clients) {
  const p = normalize(profileName);
  if (p.length < 3) return null;
  const exact = clients.find((c) => normalize(c.name) === p);
  if (exact) return exact;
  const partial = clients
    .filter((c) => {
      const n = normalize(c.name);
      return n.length >= 3 && (p.includes(n) || n.includes(p));
    })
    .sort((a, b) => normalize(b.name).length - normalize(a.name).length);
  return partial[0] || null;
}

// Troca {{chave}} pelos valores em qualquer string de um objeto JSON.
export function fill(template, vars) {
  if (typeof template === 'string') {
    return template.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ''));
  }
  if (Array.isArray(template)) return template.map((t) => fill(t, vars));
  if (template && typeof template === 'object') {
    return Object.fromEntries(Object.entries(template).map(([k, v]) => [k, fill(v, vars)]));
  }
  return template;
}

// Responsável no Tarefy: só quem está na lista permitida (RESPONSIBLE_ALLOWED, primeiros nomes no Tarefy;
// padrão Caique e Christian). Procura na equipe da demanda: designer, depois o resto da equipe de criação,
// depois os demais colaboradores. Ninguém da lista: o primeiro permitido.
const MLABS_ALIASES = { chris: 'christian' };
export function allowedFirstNames() {
  return (process.env.RESPONSIBLE_ALLOWED || 'caique,christian').split(',').map((s) => normalize(s.trim())).filter(Boolean);
}
export function pickResponsible(wf, users, allowed = allowedFirstNames()) {
  const first = (s) => normalize(String(s || '').trim().split(/\s+/)[0]);
  const allowedUsers = allowed.map((a) => users.find((u) => first(u.name) === a)).filter(Boolean);
  const collab = (wf?.collaborators || []).filter((c) => c?.name);
  const ordered = [
    ...collab.filter((c) => c.type === 'creator' && c.design === true),
    ...collab.filter((c) => c.type === 'creator' && c.design !== true),
    ...collab.filter((c) => c.type !== 'creator'),
  ];
  for (const c of ordered) {
    const f = first(c.name);
    const target = MLABS_ALIASES[f] || f;
    const u = allowedUsers.find((x) => first(x.name) === target);
    if (u) return u;
  }
  return allowedUsers[0] || null;
}
