// Entrega da arte (anexos do Tarefy -> demanda do mLabs) e volta do mLabs (ajuste reabre a tarefa, aprovação é registrada).
import { tarefy, taskStatus } from './tarefy.js';

const log = (...a) => console.log('[delivery]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const payloadOf = (r) => r?.structuredContent ?? (() => {
  try {
    return JSON.parse((r?.content || []).map((c) => c.text).join('') || '{}');
  } catch {
    return {};
  }
})();

// Procura um campo em qualquer profundidade.
function deepFind(value, test, depth = 0) {
  if (depth > 6 || value == null) return undefined;
  if (typeof value !== 'object') return undefined;
  for (const [k, v] of Object.entries(value)) {
    if (test(k, v)) return v;
    const found = deepFind(v, test, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

const EXT_TYPE = {
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image',
  mp4: 'video', mov: 'video', webm: 'video',
  pdf: 'document', doc: 'document', docx: 'document', ppt: 'document', pptx: 'document',
};

// Anexos da tarefa: [{ name, url, kind }] (kind = image | video | document), na ordem em que foram anexados.
export async function taskAttachments(taskId) {
  const raw = await tarefy.request('GET', `/v2/tasks/${taskId}/attachments`);
  // Acha a lista de anexos em qualquer nível da resposta (array de objetos).
  const findList = (v, d = 0) => {
    if (d > 5 || v == null) return null;
    if (Array.isArray(v)) return v.length && typeof v[0] === 'object' ? v : null;
    if (typeof v === 'object') {
      const keys = Object.keys(v).sort((a, b) => /attach|file|item|data/i.test(b) - /attach|file|item|data/i.test(a));
      for (const k of keys) {
        const f = findList(v[k], d + 1);
        if (f) return f;
      }
    }
    return null;
  };
  const list = findList(raw) || [];
  if (!list.length) {
    const shape = (v, d = 0) => (d > 3 || v == null || typeof v !== 'object' ? typeof v : Array.isArray(v) ? `array(${v.length})` : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x, d + 1)])));
    log('nenhum anexo encontrado; formato da resposta:', JSON.stringify(shape(raw)));
  }
  const out = [];
  for (const a of list) {
    const name = String(a.nome ?? a.name ?? a.original_name ?? a.originalName ?? a.filename ?? a.file_name ?? a.title ?? 'arquivo');
    const mime = String(a.mime_type ?? a.mimeType ?? a.content_type ?? a.contentType ?? a.type ?? '');
    let url = Object.entries(a).find(([k, v]) => /url|link|path|src/i.test(k) && typeof v === 'string' && /^https?:\/\//.test(v))?.[1];
    if (!url) url = deepFind(a, (k, v) => typeof v === 'string' && /^https?:\/\//.test(v));
    // Sem link pronto: tenta o endpoint de download do anexo.
    if (!url && a.id !== undefined) {
      const d = await tarefy.request('GET', `/v2/tasks/${taskId}/attachments/${a.id}/download`).catch(() => null);
      url = typeof d === 'string' && /^https?:/.test(d) ? d : deepFind(d, (k, v) => typeof v === 'string' && /^https?:\/\//.test(v));
    }
    log('anexo', name, 'campos:', Object.keys(a).join(','), 'tem link:', Boolean(url));
    // Extensão pelo nome; sem ela, pelo caminho do arquivo no link (S3 guarda a extensão).
    const extOf = (str) => {
      const m = String(str || '').split('?')[0].match(/\.([a-z0-9]{2,5})$/i);
      return m ? m[1].toLowerCase() : '';
    };
    const ext = extOf(name) || extOf(a.arquivo) || extOf(url);
    const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : /pdf|word|powerpoint|presentation|document/.test(mime) ? 'document' : EXT_TYPE[ext];
    if (!url) {
      log('anexo sem link', name, Object.keys(a));
      continue;
    }
    if (!kind) {
      log('anexo ignorado (tipo não aceito pelo mLabs)', name, mime);
      continue;
    }
    out.push({ name, url, kind });
  }
  return out;
}

// Sobe um anexo no mLabs pelo link (o S3 do Tarefy devolve link temporário) e espera ficar pronto.
async function uploadToMlabs(mlabs, att, channels) {
  const res = payloadOf(await mlabs.callTool('upload_media', { mediaUrl: att.url, ...(channels?.length ? { channels } : {}) }));
  const idOf = (p) => deepFind(p, (k, v) => /^(imageId|videoId|documentId|mediaId)$/.test(k) && typeof v === 'string' && v.length > 3);
  let mediaId = idOf(res);
  const uploadId = deepFind(res, (k, v) => k === 'uploadId' && typeof v === 'string');
  // Vídeo pode demorar: consulta até ~35s.
  for (let i = 0; !mediaId && uploadId && i < 12; i++) {
    await sleep(3000);
    const st = payloadOf(await mlabs.callTool('get_media_upload', { uploadId }));
    const status = String(deepFind(st, (k) => k === 'status') ?? '');
    if (/failed|expired/i.test(status)) throw new Error(`mLabs recusou ${att.name}: ${deepFind(st, (k) => k === 'message') ?? status}`);
    mediaId = idOf(st);
  }
  if (!mediaId) throw new Error(`mLabs ainda processando ${att.name}; finalize de novo em alguns minutos`);
  return { type: att.kind, mediaId };
}

// Legenda escrita no Tarefy: o comentário mais recente que começa com "Legenda:".
export function captionFromComments(texts) {
  const plain = (h) =>
    String(h ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  for (let i = texts.length - 1; i >= 0; i--) {
    const t = plain(texts[i]);
    const m = t.match(/^legenda\s*:\s*([\s\S]+)$/i);
    if (m && m[1].trim()) return m[1].trim();
  }
  return null;
}

// A demanda já tem legenda no mLabs?
export function existingCaption(wf) {
  if (wf?.text && String(wf.text).trim()) return true;
  return (wf?.captions || []).some((c) => c?.text && String(c.text).trim());
}

// Grava mídia e/ou legenda no post. Tenta legenda geral + por canal; se o mLabs recusar o formato por canal, manda só a geral.
async function setContent(mlabs, workflowId, { media, caption, channels }) {
  const base = { workflowId, ...(media?.length ? { media } : {}) };
  if (!caption) return mlabs.callTool('set_workflow_post_content', base);
  const withChannels = { ...base, text: caption, ...(channels.length ? { captions: channels.map((k) => ({ channelSourceKey: k, text: caption })) } : {}) };
  try {
    return await mlabs.callTool('set_workflow_post_content', withChannels);
  } catch (e) {
    if (!channels.length) throw e;
    log('legenda por canal recusada, tentando só a geral:', e.message);
    return mlabs.callTool('set_workflow_post_content', { ...base, text: caption });
  }
}

// Capa de vídeo: imagem com "capa", "cover" ou "thumb" no nome; ou, quando os anexos são só um vídeo e
// uma imagem logo depois dele, essa imagem. A capa não entra no carrossel.
export function splitCover(atts) {
  const isCoverName = (a) => a.kind === 'image' && /(capa|cover|thumb)/i.test(a.name);
  let cover = atts.find(isCoverName);
  if (!cover && atts.length === 2 && atts[0].kind === 'video' && atts[1].kind === 'image') cover = atts[1];
  if (!cover || !atts.some((a) => a.kind === 'video')) return { items: atts, cover: null };
  return { items: atts.filter((a) => a !== cover), cover };
}

// Leva os anexos (e a legenda, se houver) da tarefa para o post da demanda.
export async function deliverAttachments(mlabs, taskId, workflowId, wf, { caption } = {}) {
  const all = await taskAttachments(taskId);
  const channels = [...new Set((wf?.captions || []).map((c) => c.channelSourceKey).filter(Boolean))];
  if (!all.length && !caption) return { files: 0, names: [] };
  const { items: atts, cover } = splitCover(all);
  const media = [];
  for (const att of atts) media.push(await uploadToMlabs(mlabs, att, channels));
  if (cover) {
    // Sobe sem filtro de canal: Reels não aceita imagem como post, mas aceita como capa.
    const c = await uploadToMlabs(mlabs, cover, []);
    for (const m of media) if (m.type === 'video') m.coverImageId = c.mediaId;
  }
  await setContent(mlabs, workflowId, { media, caption, channels });
  return { files: media.length, names: atts.map((a) => a.name), cover: cover?.name || null, caption: Boolean(caption) };
}

// Número público da tarefa (o que aparece como #31538), quando vier no detalhe.
export function publicNumber(task) {
  // No detalhe da API, id é o interno e task_id é o número público (#31538).
  const tid = task?.task_id !== undefined && String(task.task_id) !== String(task?.id) ? task.task_id : undefined;
  const v = task?.number ?? task?.public_number ?? task?.publicNumber ?? task?.task_number ?? task?.idTask ?? tid ?? task?.code;
  return v !== undefined && /^\d+$/.test(String(v)) ? Number(v) : undefined;
}

// Reabre uma tarefa finalizada. A API do app usa PATCH /task/reopen; tenta os formatos de corpo
// conhecidos e confirma pelo status que a tarefa voltou a ficar aberta.
export async function reopenTask(internalId, publicId) {
  const attempts = [
    ['PATCH', '/task/reopen', { idTask: publicId }],
    ['PATCH', '/task/reopen', { idTask: internalId }],
    ['PATCH', '/task/reopen', { id: internalId }],
    ['PATCH', '/task/reopen', { taskId: internalId }],
    ['PATCH', `/v2/tasks/${internalId}/reopen`, {}],
    ['POST', `/v2/tasks/${internalId}/reopen`, {}],
  ].filter(([, , b]) => !Object.values(b).includes(undefined));
  for (const [method, path, body] of attempts) {
    const ok = await tarefy.request(method, path, body).then(() => true).catch(() => false);
    if (!ok) continue;
    const st = taskStatus(await tarefy.getTask(internalId));
    if (String(st) !== '1') return { reopened: true, via: `${method} ${path} ${Object.keys(body).join(',')}` };
  }
  return { reopened: false };
}

// Texto do último pedido de ajuste no histórico da demanda (o que o cliente escreveu, quando vier).
export async function lastAdjustment(mlabs, workflowId) {
  const hist = payloadOf(await mlabs.callTool('get_workflow_historic', { workflowId }).catch(() => null));
  const events = [];
  const walk = (v, d = 0) => {
    if (d > 6 || v == null || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, d + 1));
    const txt = JSON.stringify(v).toLowerCase();
    if (/adjust|ajuste/.test(txt) && Object.values(v).some((x) => typeof x !== 'object')) events.push(v);
    Object.values(v).forEach((x) => walk(x, d + 1));
  };
  walk(hist);
  const ev = events[events.length - 1] || events[0];
  if (!ev) return { id: null, text: null };
  const text = ev.adjustment ?? ev.comment ?? ev.message ?? ev.description ?? ev.text ?? deepFind(ev, (k, v) => /adjust|comment|message|text/i.test(k) && typeof v === 'string' && v.length > 3) ?? null;
  // O histórico nem sempre traz id: identifica pelo número do pedido e por um resumo do texto.
  const hash = [...String(text ?? JSON.stringify(ev))].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);
  const id = ev.id ?? ev.createdAt ?? ev.date ?? ev.created_at ?? `n${events.length}-${hash}`;
  return { id: String(id), count: events.length, text, by: ev.name ?? ev.userName ?? ev.author ?? deepFind(ev, (k, v) => /name/i.test(k) && typeof v === 'string') ?? null };
}
