// Confere o token do Tarefy e mostra projetos, colunas, tipos e pessoas para preencher o .env.
import { tarefy } from '../lib/tarefy.js';

const options = await tarefy.creationOptions();
console.log('== Opções de criação de tarefa ==');
console.log(JSON.stringify(options, null, 2).slice(0, 8000));

const teams = await tarefy.teamOptions().catch((e) => ({ erro: e.message }));
console.log('\n== Times e pessoas ==');
console.log(JSON.stringify(teams, null, 2).slice(0, 8000));
