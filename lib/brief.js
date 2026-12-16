// Monta o conteúdo estruturado da tarefa no Tarefy a partir do get_workflow do mLabs.

export const MLABS_TASKS_URL = 'https://workflow.mlabs.io/';

const CHANNELS = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  pinterest: 'Pinterest',
  threads: 'Threads',
  google: 'Google Meu Negócio',
  x: 'X',
  twitter: 'X',
};

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

// Briefing pode vir em HTML ou texto puro. Devolve linhas de texto, links preservados como URL.
export function briefingLines(briefing) {
  let s = String(briefing ?? '');
  if (/<[a-z][\s\S]*>/i.test(s)) {
    s = s
      .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, text) => {
        const t = text.replace(/<[^>]+>/g, '').trim();
        return t && t !== href ? `${t} (${href})` : href;
      })
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li[^>]*>/gi, '\n• ')
      .replace(/<\/(p|div|h\d|li|ul|ol)>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    s = decodeEntities(s);
  }
  return s
    .split('\n')
    .map((l) => l.replace(/\s+$/g, ''))
    .reduce((acc, l) => (l === '' && acc[acc.length - 1] === '' ? acc : [...acc, l]), [])
    .join('\n')
    .trim()
    .split('\n');
}

export function formatDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', ' às');
}

function channelName(key) {
  const k = String(key || '').toLowerCase();
  const base = Object.keys(CHANNELS).find((c) => k.startsWith(c));
  if (!base) return key;
  const KIND = { reels: 'Reels', feed: 'Feed', story: 'Stories', stories: 'Stories', personal: 'pessoal', page: 'página', company: 'página', carousel: 'carrossel', video: 'vídeo', shorts: 'Shorts' };
  const kind = k.slice(base.length).replace(/^[_-]/, '').split('_').filter(Boolean).map((w) => KIND[w] ?? w).join(' ');
  return kind ? `${CHANNELS[base]} (${kind})` : CHANNELS[base];
}

// Junta os dados úteis da demanda num objeto simples.
export function workflowInfo(wf = {}, { profileName, title } = {}) {
  const collab = Array.isArray(wf.collaborators) ? wf.collaborators : [];
  const byType = (t) => collab.filter((c) => c.type === t).map((c) => c.name).filter(Boolean);
  const channels = [...new Set((wf.captions || []).map((c) => channelName(c.channelSourceKey)).filter(Boolean))];
  const captions = (wf.captions || [])
    .filter((c) => c.text && c.text.trim())
    .map((c) => ({ channel: channelName(c.channelSourceKey), text: c.text.trim() }));
  return {
    title: wf.title || title,
    profile: profileName,
    status: wf.statusLabel || wf.status,
    date: formatDate(wf.date),
    channels,
    creator: byType('creator')[0],
    owner: byType('owner_demand')[0],
    approvers: byType('external_approver'),
    briefing: briefingLines(wf.briefing).filter((l, i, a) => a.length > 1 || l),
    text: wf.text && String(wf.text).trim(),
    captions,
  };
}

const URL_RE = /(https?:\/\/[^\s)]+)/g;

// Texto com links clicáveis em ops do Quill.
function textOps(line) {
  const ops = [];
  let last = 0;
  for (const m of line.matchAll(URL_RE)) {
    if (m.index > last) ops.push({ insert: line.slice(last, m.index) });
    ops.push({ insert: m[0], attributes: { link: m[0] } });
    last = m.index + m[0].length;
  }
  if (last < line.length) ops.push({ insert: line.slice(last) });
  return ops;
}

// Descrição da tarefa (Quill delta): resumo, link do mLabs e briefing.
export function descriptionOps(info, { briefing = false } = {}) {
  const ops = [];
  const heading = (t) => ops.push({ insert: t }, { insert: '\n', attributes: { header: 3 } });
  const field = (label, value) => {
    if (!value) return;
    ops.push({ insert: `${label}: `, attributes: { bold: true } }, ...textOps(String(value)), { insert: '\n', attributes: { list: 'bullet' } });
  };

  heading('Demanda do mLabs');
  field('Perfil', info.profile);
  field('Canais', info.channels.join(', '));
  field('Publicação prevista', info.date);
  field('Status no mLabs', info.status);
  field('Criado por', info.creator);
  field('Dono da demanda', info.owner);
  field('Aprovação do cliente', info.approvers.join(', '));
  ops.push(
    { insert: 'Abrir no mLabs: ', attributes: { bold: true } },
    { insert: 'Gestão de Tarefas', attributes: { link: MLABS_TASKS_URL } },
    { insert: ` (procure por "${info.title}")` },
    { insert: '\n', attributes: { list: 'bullet' } },
  );

  if (!briefing) {
    ops.push({ insert: 'O briefing completo do mLabs está nos comentários desta tarefa.\n', attributes: { italic: true } });
    return ops;
  }
  heading('Briefing');
  if (info.briefing.length && info.briefing.some(Boolean)) {
    for (const line of info.briefing) {
      ops.push(...textOps(line), { insert: '\n' });
    }
  } else {
    ops.push({ insert: 'Sem briefing no mLabs.\n', attributes: { italic: true } });
  }

  if (info.text || info.captions.length) {
    heading('Legenda já escrita');
    if (info.text) ops.push(...textOps(info.text), { insert: '\n' });
    for (const c of info.captions) {
      ops.push({ insert: `${c.channel}: `, attributes: { bold: true } }, ...textOps(c.text), { insert: '\n' });
    }
  }
  return ops;
}

// Mesmo conteúdo em HTML, para o comentário da tarefa.
export function commentHtml(info) {
  const link = (s) => esc(s).replace(URL_RE, (u) => `<a href="${u}" target="_blank">${u}</a>`);
  const li = (label, value) => (value ? `<li><strong>${label}:</strong> ${link(value)}</li>` : '');
  const briefing = info.briefing.some(Boolean)
    ? info.briefing.map((l) => `<p>${l ? link(l) : '<br>'}</p>`).join('')
    : '<p><em>Sem briefing no mLabs.</em></p>';
  const captions = [info.text && `<p>${link(info.text)}</p>`, ...info.captions.map((c) => `<p><strong>${esc(c.channel)}:</strong> ${link(c.text)}</p>`)]
    .filter(Boolean)
    .join('');
  return [
    '<h3>Demanda do mLabs</h3>',
    '<ul>',
    li('Perfil', info.profile),
    li('Canais', info.channels.join(', ')),
    li('Publicação prevista', info.date),
    li('Status no mLabs', info.status),
    li('Criado por', info.creator),
    li('Dono da demanda', info.owner),
    li('Aprovação do cliente', info.approvers.join(', ')),
    `<li><strong>Abrir no mLabs:</strong> <a href="${MLABS_TASKS_URL}" target="_blank">Gestão de Tarefas</a> (procure por "${esc(info.title)}")</li>`,
    '</ul>',
    '<h3>Briefing</h3>',
    briefing,
    captions ? `<h3>Legenda já escrita</h3>${captions}` : '',
  ].join('');
}

// Resumo em HTML (descrição de tarefas já criadas, que a API aceita como texto).
export function summaryHtml(info) {
  const full = commentHtml(info);
  return full.slice(0, full.indexOf('<h3>Briefing</h3>')) + '<p><em>O briefing completo do mLabs está nos comentários desta tarefa.</em></p>';
}
