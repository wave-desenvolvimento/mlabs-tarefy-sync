import { withMlabs } from '../lib/mlabs.js';
import { config } from '../lib/config.js';
import { tarefy } from '../lib/tarefy.js';
import { extractMlabsItems, extractProfiles, friendlyTitle } from '../lib/mapping.js';

// USO ÚNICO (16/12/2026): renomeia as 14 primeiras tarefas, criadas com "[mLabs #id] Título",
// para o título amigável "Título · Perfil". Só mexe nestes IDs internos do Tarefy.
// Sem ?run=1 só mostra o que faria. Pode ser apagado depois de rodar.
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
    const { items, profiles } = await withMlabs(async (m) => ({
      items: extractMlabsItems(await m.callTool(config.mlabs.listTool, { status: ['waiting_for_content'], limit: 100 })),
      profiles: extractProfiles(await m.callTool('list_profiles', {})),
    }));
    const run = req.query?.run === '1';
    // Coluna de destino (TAREFY_COLUMN_ID por ID ou nome, ex.: "mLabs").
    const columnId = await tarefy.resolveColumnId(config.tarefy.projectId, config.tarefy.columnId);
    const out = [];
    for (const [tarefyId, prefix] of Object.entries(CREATED)) {
      const item = items.find((i) => i.id.startsWith(prefix));
      if (!item) {
        out.push({ tarefyId, skipped: 'demanda não está mais aguardando conteúdo no mLabs' });
        continue;
      }
      const title = friendlyTitle(item.title, item.profileId ? profiles.get(item.profileId) : undefined);
      if (!run) {
        out.push({ tarefyId, title, columnId, preview: true });
        continue;
      }
      const r = { tarefyId, title };
      if (req.query?.only !== 'move') {
        try {
          await tarefy.request('PATCH', `/v2/tasks/${tarefyId}`, { title });
          r.renamed = true;
        } catch (e) {
          r.renameError = e.message;
        }
      }
      // O endpoint de mover usa o número público da tarefa (#31524 = ID interno 607945, em sequência).
      const publicId = 31524 + (Number(tarefyId) - 607945);
      r.publicId = publicId;
      try {
        await tarefy.moveTask(publicId, columnId);
        r.moved = true;
      } catch (e) {
        r.moveError = e.message;
      }
      out.push(r);
    }
    res.status(200).json({ run, columnId, results: out });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
