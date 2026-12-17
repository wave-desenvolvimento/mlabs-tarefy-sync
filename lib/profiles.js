// Perfil do mLabs -> cliente e contrato do Tarefy.
// Para mudar sem mexer no código: variável PROFILE_MAP na Vercel, no mesmo formato (é somada a esta lista).
import { normalize } from './mapping.js';

const DEFAULT_MAP = {
  Buson: { client: 'BUSON', contract: 'Buson | Design 60h' },
  Wave: { client: 'WAVE', contract: 'WAVE | Equipe de Criação' },
  'Digital Club': { client: 'Ecossistema JC', contract: 'Digital Club | Design' },
  'Jonathan Cardoso': { client: 'Ecossistema JC', contract: 'JC Cliente' },
};

function profileMap() {
  let extra = {};
  try {
    extra = process.env.PROFILE_MAP ? JSON.parse(process.env.PROFILE_MAP) : {};
  } catch {
    console.log('[profiles] PROFILE_MAP inválido, usando só a lista padrão');
  }
  return { ...DEFAULT_MAP, ...extra };
}

// Palavras do nome (sem acento, caixa e pontuação).
const words = (t) => normalize(t).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

// Mesmo nome; senão, o item que tem todas as palavras pedidas (o mais curto, se houver mais de um).
function pickByName(list, wanted) {
  const w = words(wanted);
  const exact = list.find((x) => words(x.name).join(' ') === w.join(' '));
  if (exact) return exact;
  const all = list.filter((x) => {
    const xs = new Set(words(x.name));
    return w.every((p) => xs.has(p));
  });
  return all.sort((a, b) => words(a.name).length - words(b.name).length)[0] || null;
}

// Regra do perfil, se houver: { client, contract } com os nomes no Tarefy.
export function ruleFor(profileName) {
  if (!profileName) return null;
  const map = profileMap();
  const key = Object.keys(map).find((k) => normalize(k) === normalize(profileName));
  return key ? map[key] : null;
}

// Resolve cliente e contrato pelos nomes da regra. Devolve null em cada um que não achar.
export async function resolveClientContract(rule, clients, listContracts) {
  const client = pickByName(clients, rule.client);
  if (!client) return { client: null, contract: null };
  const contracts = await listContracts(client.id);
  const contract = rule.contract ? pickByName(contracts, rule.contract) : null;
  if (rule.contract && !contract) console.log('[profiles] contrato não encontrado:', rule.contract, '| contratos do cliente:', contracts.map((c) => c.name).join(' ; '));
  return { client, contract };
}
