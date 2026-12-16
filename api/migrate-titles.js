import { withMlabs } from '../lib/mlabs.js';
import { config } from '../lib/config.js';
import { tarefy } from '../lib/tarefy.js';
import { workflowInfo, descriptionHtml, descriptionOps } from '../lib/brief.js';
import { extractMlabsItems, extractProfiles, friendlyTitle, creatorName, matchUser } from '../lib/mapping.js';

// USO ÚNICO (16/12/2026) para as 14 primeiras tarefas criadas pelo sync.
//   sem parâmetros          -> só mostra o que faria
//   ?run=1                  -> renomeia e move para a coluna configurada
//   ?run=1&only=move        -> só move
//   ?run=1&only=responsible -> troca o responsável pelo criador da demanda no mLabs
//   ?run=1&only=desc        -> descrição estruturada com o briefing do mLabs
//   ?only=html              -> só devolve o HTML da descrição (não altera nada)
//   &task=607958            -> limita a um ID interno
// Só mexe nestes IDs. Pode ser apagado depois de usado.
const CREATED = {
  607945: 'ext_MmExODRkNmQtNWQ0ZS00OGE1LWIxMTUtMmU3NjNmN2QwNTA3',
  607946: 'ext_MmRlNTVjNmUtZDAxNS00NzFmLTk2ODEtMmRiNmQ5NGRmOWRi',
  607947: 'ext_NTQ2ZGJmZDAtN2MwNS00MjhjLWEzNTMtY2ZkZTY5NjhiMjU2',
  607948: 'ext_OTQ0MDQ3OGMtMGM3NS00OWVjLWFmMTAtZTQ2ZDA0N2E3MzVh',
  607949: 'ext_ZmRhYzU4ZDYtZjYwNS00MmQxLTlkMGYtMzc0OTkzMmI1ZTBi',
  607950: 'ext_ZmJkOTdmZWEtYjNjMC00ZmQxLWE4MTUtNGQxM2RmZTlhOThh',
  607951: 'ext_NmJjMjA0YjUtM2M1YS00YTJiLWJkYTgtMTg5NTFjNzAzNjM0',
  607952: 'ext_ZGY0YzcxNWUtODk5Ny00MTZlLTg2YzAtOTM4ZTMxYjJlOTVi',
  607953: 'ext_ZWFmODIxOTItMDQ1Zi00Y2Q0LWI3ZmUtZWVkMDJhMjRmNjJm',
  607954: 'ext_MjU5OTY0YzUtZjRlYS00MGJiLTgzNzQtZDc2ZDE1OTU5ZTdh',
  607955: 'ext_YTNmYTViYjgtYjlkNy00ZDVjLWJiY2UtOGJhOGRkNDYwZDgz',
  607956: 'ext_YTdlMGQ5YWMtNzJlYy00NGEwLTkzMmUtMzIyZDE4NDc1ZmRh',
  607957: 'ext_M2NkOWYzNDItZGE0NC00OTlhLThmYTItNmUxOWI1NmVhMWFj',
  607958: 'ext_NGU0ZDU3NGUtNmNhNC00ZTBkLWIwMTItYmQzYjY5ZDk1MTIy',
};

export default async function handler(req, res) {
  try {
    // ?probe=1&task=ID: mostra os campos de descrição da tarefa e testa formatos de atualização (só nessa tarefa).
    if (req.query?.probe === '1' && req.query?.task) {
      const id = Number(req.query.task);
      const pick = (t) => {
        const out = {};
        const walk = (v, p, d = 0) => {
          if (d > 4 || v == null) return;
          if (typeof v === 'object') return Object.entries(v).forEach(([k, x]) => walk(x, p ? `${p}.${k}` : k, d + 1));
          if (/desc|delta|yjs|ydoc|content|version|html/i.test(p)) out[p] = typeof v === 'string' ? `${v.length}: ${v.slice(0, 80)}` : v;
        };
        walk(t, '');
        return out;
      };
      const result = { before: pick(await tarefy.getTask(id)) };
      const variant = req.query.variant;
      if (variant) {
        const ops = [{ insert: 'Teste API ' + new Date().toISOString() + '\n' }];
        const bodies = {
          initial: { initialDescription: { format: 'quill-delta-v1', ops } },
          json: { description: JSON.stringify({ ops }) },
          delta: { description_delta: { ops } },
        };
        const paths = { patch: ['PATCH', `/v2/tasks/${id}`], put: ['PUT', `/v2/tasks/${id}/description`], post: ['POST', `/v2/tasks/${id}/description`] };
        const [method, path] = paths[req.query.path || 'patch'];
        try {
          result.response = await tarefy.request(method, path, bodies[variant]);
        } catch (e) {
          result.error = e.message.slice(0, 300);
        }
        result.after = pick(await tarefy.getTask(id));
      }
      return res.status(200).json(result);
    }

    // ?tools=1 lista as ferramentas do mLabs ligadas a mídia, conteúdo, ajustes e comentários.
    if (req.query?.tools === '1') {
      const tools = await withMlabs((m) => m.listTools());
      const names = req.query?.names ? String(req.query.names).split(',') : null;
      if (names) return res.status(200).json((tools.tools || tools).filter((t) => names.includes(t.name)).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })));
      const list = (tools.tools || tools).map((t) => ({ name: t.name, desc: (t.description || '').slice(0, 160), args: Object.keys(t.inputSchema?.properties || {}) }));
      const re = /media|upload|file|attach|content|caption|workflow|comment|adjust|approv|feedback|asset|image|video/i;
      return res.status(200).json(list.filter((t) => re.test(t.name) || re.test(t.desc)));
    }

    // ?inspect=1 mostra só os NOMES dos campos de get_workflow (e links), para montar a descrição.
    if (req.query?.inspect === '1') {
      const info = await withMlabs(async (m) => {
        const list = extractMlabsItems(await m.callTool(config.mlabs.listTool, { status: ['waiting_for_content'], limit: 1 }));
        const r = await m.callTool('get_workflow', { workflowId: list[0].id });
        const payload = r.structuredContent ?? JSON.parse((r.content || []).map((c) => c.text).join('') || '{}');
        const paths = [];
        const links = [];
        const walk = (v, p) => {
          if (v && typeof v === 'object') return Object.entries(v).forEach(([k, x]) => walk(x, Array.isArray(v) ? `${p}[]` : `${p}.${k}`));
          paths.push(`${p} (${typeof v}${typeof v === 'string' ? `, ${v.length}` : ''})`);
          if (typeof v === 'string' && /^https?:\/\//.test(v) && /mlabs/i.test(v)) links.push(`${p}: ${v}`);
        };
        walk(payload, '');
        return { paths: [...new Set(paths)].slice(0, 150), links: links.slice(0, 10) };
      });
      return res.status(200).json(info);
    }

    const { items, profiles } = await withMlabs(async (m) => ({
      items: extractMlabsItems(await m.callTool(config.mlabs.listTool, { status: ['waiting_for_content'], limit: 100 })),
      profiles: extractProfiles(await m.callTool('list_profiles', {})),
    }));
    const run = req.query?.run === '1';
    const only = req.query?.only;
    // ?only=html devolve a descrição pronta para colar no editor do Tarefy (sem alterar nada).
    if (only === 'html') res.setHeader('Access-Control-Allow-Origin', 'https://app.tarefy.com');
    const columnId = await tarefy.resolveColumnId(config.tarefy.projectId, config.tarefy.columnId);
    const users = await tarefy.listUsers().catch(() => []);
    const defaultIds = config.tarefy.responsibleIds.map(Number);
    const out = [];
    const onlyTask = req.query?.task;
    const entries = Object.entries(CREATED).filter(([id]) => !onlyTask || id === String(onlyTask));
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    // Detalhes de cada demanda (briefing etc.) quando o modo é brief.
    const details = new Map();
    if (only === 'brief' || only === 'desc' || only === 'html') {
      await withMlabs(async (m) => {
        for (const [, prefix] of entries) {
          const item = items.find((i) => i.id.startsWith(prefix));
          if (!item) continue;
          const r = await m.callTool('get_workflow', { workflowId: item.id });
          details.set(prefix, r.structuredContent ?? JSON.parse((r.content || []).map((c) => c.text).join('') || '{}'));
        }
      });
    }

    for (const [tarefyId, prefix] of entries) {
      // O número público da tarefa segue a mesma sequência (#31524 = ID interno 607945).
      const publicId = 31524 + (Number(tarefyId) - 607945);
      const item = items.find((i) => i.id.startsWith(prefix));
      if (!item) {
        out.push({ publicId, skipped: 'demanda não está mais aguardando conteúdo no mLabs' });
        continue;
      }
      const title = friendlyTitle(item.title, item.profileId ? profiles.get(item.profileId) : undefined);
      const creator = creatorName(item.raw);
      const user = creator ? matchUser(creator, users) : null;
      const r = { publicId, title, creator, responsible: user?.name ?? null };

      if (only === 'html') {
        const info = workflowInfo(details.get(prefix) || item.raw, { profileName: profiles.get(item.profileId), title: item.title });
        out.push({ ...r, html: descriptionHtml(info) });
        continue;
      }
      if (!run) {
        out.push({ ...r, preview: true });
        continue;
      }
      if (!only) {
        try {
          await tarefy.request('PATCH', `/v2/tasks/${tarefyId}`, { title });
          r.renamed = true;
        } catch (e) {
          r.renameError = e.message;
        }
      }
      if (!only || only === 'move') {
        try {
          await tarefy.moveTask(publicId, columnId);
          r.moved = true;
        } catch (e) {
          r.moveError = e.message;
        }
      }
      if (only === 'responsible') {
        if (!user) r.responsibleSkipped = 'criador sem correspondência no Tarefy';
        else if (defaultIds.includes(Number(user.id))) r.responsibleSkipped = 'já é o responsável padrão';
        else {
          try {
            await tarefy.addResponsible(tarefyId, user.id);
            for (const id of defaultIds) await tarefy.removeResponsible(tarefyId, id).catch(() => {});
            r.responsibleChanged = true;
          } catch (e) {
            r.responsibleError = e.message;
          }
        }
      }
      if (only === 'brief' || only === 'desc') {
        const info = workflowInfo(details.get(prefix) || item.raw, { profileName: profiles.get(item.profileId), title: item.title });
        r.briefingLines = info.briefing.length;
        try {
          await tarefy.request('PATCH', `/v2/tasks/${tarefyId}`, { description: JSON.stringify(descriptionOps(info)) });
          r.description = true;
        } catch (e) {
          r.descriptionError = e.message.slice(0, 200);
        }
      }
      out.push(r);
      if (run) await sleep(500);
    }
    res.status(200).json({ run, only: only ?? null, columnId, users: users.length, usersSource: tarefy.usersSource ?? null, results: out });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
