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

// Mesmo nome (sem acento/caixa); senão, um contém o outro.
function pickByName(list, wanted) {
  const w = normalize(wanted);
  return list.find((x) => normalize(x.name) === w) || list.find((x) => normalize(x.name).includes(w) || (normalize(x.name).length > 3 && w.includes(normalize(x.name)))) || null;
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
  return { client, contract };
}
