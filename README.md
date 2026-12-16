# mlabs-tarefy-sync

Integração em duas vias entre o mLabs e o Tarefy, rodando na Vercel.

- **mLabs → Tarefy:** um cron chama o MCP da mLabs, lista as pendências e cria uma tarefa no Tarefy para cada uma que ainda não existe.
- **Tarefy → mLabs:** uma ação de webhook `TASK_UPDATED` do Tarefy chama o serviço. Quando a tarefa chega num status configurado, o serviço executa a ferramenta correspondente no mLabs (aprovar, pedir ajuste etc.).

Não usa banco. O vínculo fica no título da tarefa do Tarefy (`[mLabs #ID] Título`) e cada ação já feita deixa um comentário interno `[sync:status-N]`, que impede repetir a mesma ação.

## Endpoints

| Rota | Uso |
| --- | --- |
| `POST /api/webhooks/tarefy` | Recebe o webhook do Tarefy. Exige o header `X-Webhook-Token`. |
| `GET /api/cron/poll-mlabs` | Puxa pendências do mLabs. Exige `Authorization: Bearer CRON_SECRET` (a Vercel manda sozinha no cron). |
| `GET /api/health` | Mostra quais variáveis estão preenchidas, sem expor valores. |

## Passo a passo

### Configurar localmente

```bash
npm install
cp env.example .env   # preencha os dois tokens, WEBHOOK_TOKEN e CRON_SECRET
```

Para gerar os segredos do serviço: `openssl rand -hex 24` (um para cada).

### Descobrir as ferramentas do mLabs

```bash
npm run discover -- tarefa             # lista ferramentas com "tarefa" no nome ou descrição
npm run discover -- call NOME '{...}'  # chama uma e mostra o formato da resposta
```

Escolha a ferramenta que lista as pendências e coloque em `MLABS_TOOL_LIST` (e os argumentos em `MLABS_TOOL_LIST_ARGS`). O comando `call` também mostra quais itens o sync vai enxergar. Se vier vazio, ajuste `extractMlabsItems` em `lib/mapping.js`.

Escolha também as ferramentas de aprovar e pedir ajuste e monte `STATUS_ACTIONS`, por exemplo:

```json
{"1":{"tool":"FERRAMENTA_DE_APROVAR","args":{"task_id":"{{mlabsId}}"},"label":"Aprovado no mLabs"},
 "2":{"tool":"FERRAMENTA_DE_AJUSTE","args":{"task_id":"{{mlabsId}}"},"label":"Enviado para validação no mLabs"}}
```

Status do Tarefy: `0` aberta, `1` finalizada, `2` em validação.

### Descobrir os IDs do Tarefy

```bash
npm run tarefy:options
```

Preencha `TAREFY_PROJECT_ID`, `TAREFY_COLUMN_ID` e `TAREFY_RESPONSIBLE_IDS` (separados por vírgula).

### Testar sem alterar nada

Com `DRY_RUN=true`:

```bash
npm run sync:once                 # mostra o que seria criado no Tarefy
npm run sync:once -- task 12345   # simula o webhook de uma tarefa
```

### Publicar na Vercel

```bash
npx vercel link
npx vercel env add MLABS_MCP_TOKEN   # repita para cada variável do .env
npx vercel --prod
```

Abra `/api/health` para conferir. Deixe `DRY_RUN=true` no primeiro deploy, confira os logs e só depois troque para `false`.

### Cron

O `vercel.json` agenda o `poll-mlabs` a cada 10 minutos. No plano Hobby a Vercel só permite cron diário. Nesse caso, apague o bloco `crons` e use um agendador externo (cron-job.org, GitHub Actions) chamando `GET /api/cron/poll-mlabs` com o header `Authorization: Bearer <CRON_SECRET>`.

### Webhook no Tarefy

Em Configurações > Webhooks:

1. **Novo Webhook**: URL `https://SEU-PROJETO.vercel.app/api/webhooks/tarefy`.
2. **Automações > Nova Ação de Webhook**: webhook acima, evento `TASK_UPDATED`, projeto das tarefas do mLabs, payload template `{"taskId":"{{task.id}}"}` e headers extras `{"X-Webhook-Token":"<WEBHOOK_TOKEN>"}`.

## Observações

- Os caminhos da API do Tarefy (`/nodeapi/v2/...`) são os que o próprio app usa. Se algum mudar, o ajuste fica em `lib/tarefy.js`.
- Use um token do Tarefy só para a integração, com acesso apenas ao projeto necessário.
- Comentários ainda não são repassados entre as ferramentas, só mudanças de status.
- `npm test` roda os testes com a API simulada.
