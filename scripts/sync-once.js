// Roda uma vez o mLabs -> Tarefy localmente. Use DRY_RUN=true no .env para só simular.
//   npm run sync:once
//   npm run sync:once -- task <idTarefy>   -> simula o webhook de uma tarefa
import { pollMlabs, handleTarefyUpdate } from '../lib/sync.js';

const [cmd, id] = process.argv.slice(2);
const result = cmd === 'task' ? await handleTarefyUpdate(id) : await pollMlabs();
console.log(JSON.stringify(result, null, 2));
