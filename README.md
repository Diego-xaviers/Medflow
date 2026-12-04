# Diop — Sistema de Gestão para Clínicas e Óticas

SaaS multi-tenant: cada consultório tem seus próprios dados, totalmente isolados dos demais.

**Stack:** Next.js 14 (App Router) · TypeScript · Prisma · PostgreSQL · Auth.js · Tailwind · Recharts · Framer Motion

---

## Como rodar

### 1. Instalar dependências

```bash
npm install
```

### 2. Criar o banco PostgreSQL

Para desenvolvimento, um Postgres em Docker basta:

```bash
docker run --name diop-db -e POSTGRES_PASSWORD=senha -p 5432:5432 -d postgres:16
```

Em produção o banco roda na VPS, criado pelo Dokploy (veja **Deploy na VPS** abaixo).

### 3. Configurar as variáveis de ambiente

Copie o `.env.example` para `.env` e preencha:

```bash
cp .env.example .env
```

Gere o segredo do NextAuth com:

```bash
openssl rand -base64 32
```

⚠️ **Nunca comite o `.env` no Git** — ele já está no `.gitignore`.

### 4. Criar as tabelas e popular os dados

```bash
npx prisma db push
npm run db:seed
```

> Se você já tinha rodado antes e o schema mudou (novos campos de paciente, por exemplo), rode `npx prisma db push` de novo. Para recomeçar do zero: `npx prisma db push --force-reset && npm run db:seed`.

### 5. Rodar

```bash
npm run dev
```

Abre em http://localhost:3000

> **No Windows**, pare o `npm run dev` antes de rodar `npm run build`. O build
> começa com `prisma generate`, que reescreve `query_engine-windows.dll.node` —
> e o servidor de desenvolvimento mantém esse arquivo aberto, o que faz o build
> falhar com `EPERM: operation not permitted, rename`. Não é erro do projeto:
> é o Windows não deixando renomear arquivo em uso.

---

## Acessos criados pelo seed

| Papel | E-mail | Senha |
|---|---|---|
| Super admin (você) | diego@diop.com.br | diop123 |
| Dono do consultório | optometrista@exemplo.com | diop123 |
| Atendente | ana@exemplo.com | diop123 |
| Vendedora | carla@exemplo.com | diop123 |

**Link público de agendamento do consultório demo:**
http://localhost:3000/agendar/otica-exemplo-demo

---

## Como o multi-tenant funciona

Cada consultório é um **tenant**. A regra é simples e não tem exceção:

1. Toda tabela de dados tem a coluna `consultorioId`.
2. Toda rota autenticada começa com `await exigirSessao()`, que devolve o `consultorioId` — **vindo do token**, nunca do corpo da requisição.
3. Esse `consultorioId` entra no `where` de **toda** query.

Ao escrever qualquer query nova:

```ts
// ✅ certo
prisma.paciente.findMany({ where: { consultorioId, ativo: true } })

// ❌ errado — vaza dados de outros consultórios
prisma.paciente.findMany({ where: { ativo: true } })
```

Para editar ou excluir por id, use `updateMany`/`deleteMany` com o `consultorioId` no where. Assim, se alguém chutar o id de um registro de outro consultório, o resultado é zero linhas afetadas em vez de dado alheio modificado.

A **rota pública** (`/api/publico/[slug]`) é a única sem login. Ela resolve o consultório pelo slug da URL e devolve apenas o que a tela de agendamento precisa: nome, telefone, endereço, expediente, a lista de vendedoras e os profissionais que atendem — nada interno.

Os profissionais saem com `id`, porque é o que o paciente escolhe e o que volta no agendamento. É um id de agenda pública, não uma credencial: sozinho ele não abre nada, já que toda rota autenticada continua exigindo sessão.

---

## Estrutura

```
src/
├── middleware.ts        → ⚠️ tem que ficar AQUI, não na raiz do projeto
├── app/
│   ├── (sistema)/       → páginas que exigem login
│   ├── agendar/[slug]/  → página pública de agendamento (Calendly)
│   ├── login/
│   └── api/
│       ├── publico/     → rotas abertas (agendamento)
│       ├── admin/       → só SUPER_ADMIN (cria consultórios)
│       └── ...          → rotas autenticadas
├── components/
└── lib/
    ├── tenant.ts        → ⭐ o guardião do isolamento
    ├── agenda.ts        → expediente do consultório e geração de horários
    ├── auth.ts          → configuração do Auth.js
    ├── schemas.ts       → validação com Zod
    └── prisma.ts
```

Sobre o `middleware.ts`: com o `app/` dentro de `src/`, o Next **só** enxerga o
middleware se ele estiver em `src/middleware.ts`. Na raiz do projeto ele é
ignorado em silêncio — sem erro, sem aviso, e todas as páginas do sistema
passam a abrir sem login. Se um dia o arquivo voltar para a raiz, o sintoma é
esse.

O matcher deixa `/api` inteiro de fora de propósito: as rotas de API se
defendem sozinhas com `exigirSessao()` e respondem **401 em JSON**. Se o
middleware entrasse na frente delas, o `fetch` do navegador receberia o HTML
de uma tela de login e a mensagem de erro exibida ao usuário viraria lixo.

---

## Prontuário × Receita

Os dois não repetem campo nenhum, por desenho:

- **Prontuário** = o **exame**. Anamnese, acuidade visual (com e sem correção), refração encontrada, biomicroscopia, tonometria, fundoscopia, motilidade, cover test, diagnóstico e conduta.
- **Receita** = a **prescrição**. Grau de longe, adição, DP, altura, prisma, tipo e material da lente, tratamentos e validade.

O grau prescrito na receita pode diferir do encontrado no exame — o optometrista costuma ajustar por conforto e adaptação. Por isso são campos separados, e a receita pode ser vinculada ao prontuário de origem.

---

## Expediente, agenda e link público

O horário de funcionamento fica **no banco**, por consultório, e é editado em
**Configurações** (só o dono altera): hora de abertura, de fechamento, duração
da consulta e dias da semana atendidos.

Essa configuração é a fonte única para três coisas:

- os horários que o link público oferece ao paciente;
- a validação do agendamento público no servidor (dia fechado ou fora da
  janela é recusado, mesmo que alguém monte a requisição na mão);
- a duração exibida em cada atendimento na Agenda.

**Cuidado com fuso ao mexer nisso.** `new Date('2026-08-22')` é interpretado
como meia-noite **UTC** — em qualquer fuso brasileiro isso cai no dia anterior,
e o sábado passa a ser tratado como sexta. Por isso datas sem horário são
ancoradas ao meio-dia local pelo helper `diaLocal()` (`src/lib/agenda.ts`) no
servidor e por `interpretar()` (`src/lib/formato.ts`) na exibição. Ao criar
tela ou rota nova que receba `AAAA-MM-DD`, use esses helpers.

## As telas de operação

- **Conversas** reúne os atendimentos de pós-venda e recuperação do plano Ultra.
  A equipe acompanha as mensagens, assume uma conversa e responde pelo WhatsApp conectado.
- **Relatórios** — período livre (ou atalhos de 1 a 12 meses), com faturamento,
  comparecimento, origem dos pacientes, tipos de lente, ranking por vendedora e
  maiores receitas. Tudo somado no banco via `aggregate`/`groupBy`.
- **Suporte** — conversa dentro do sistema com um agente que responde na hora,
  com escalada para chamado humano. Detalhes mais abaixo.
- **Perfil** — nome, e-mail de acesso e troca de senha (que exige a senha
  atual). Salvar renova a sessão, então o cabeçalho reflete a mudança na hora.

## Deploy na VPS (Dokploy)

O app roda numa VPS com [Dokploy](https://dokploy.com), que cuida do build pelo
`Dockerfile`, do HTTPS (Traefik + Let's Encrypt) e do Postgres.

1. **Banco:** no projeto do Dokploy, **Create Service → Database → PostgreSQL**.
   Copie a **Internal Connection URL** (só funciona dentro da rede do Dokploy;
   não exponha a porta do banco).
2. **App:** **Create Service → Application**, fonte GitHub, branch `main`,
   **Build Type: Dockerfile**. Ative o **Autodeploy** para publicar a cada push.
3. **Environment:** cole as variáveis de
   [`deploy/env.producao.example`](deploy/env.producao.example) com os valores reais
   (`DATABASE_URL` = a URL interna do passo 1).
4. **Domains:** `diop.com.br`, porta do container `3000`, HTTPS ligado com
   certificado Let's Encrypt. O DNS (registro A) precisa apontar para o IP da VPS antes.
5. **Deploy.** Ao subir, o container roda `prisma db push` e cria/atualiza as
   tabelas sozinho. Se a mudança de schema apagar dados, o `db push` recusa e o
   app não sobe: veja o log, faça backup e aplique à mão.

### Cron do WhatsApp

Em **Application → Schedules**, crie um job de hora em hora (`0 * * * *`) que
roda dentro do próprio container:

```bash
node -e "fetch('http://localhost:3000/api/cron/whatsapp',{headers:{authorization:'Bearer '+process.env.CRON_SECRET}}).then(r=>process.exit(r.ok?0:1))"
```

A rota recusa qualquer chamada sem o `CRON_SECRET`.

A IA de recepção (planos Pro + IA e Ultra) tem um segundo Schedule, **a cada
10 minutos** (`*/10 * * * *`): follow-up dos leads que pararam de responder e
lembretes das consultas que ela marcou.

```bash
node -e "fetch('http://localhost:3000/api/cron/recepcao',{headers:{authorization:'Bearer '+process.env.CRON_SECRET}}).then(r=>process.exit(r.ok?0:1))"
```

### WhatsApp por QR code (Evolution API) no Pro + IA

Pro + IA e Ultra falam pela Evolution API, instalada na nossa VPS (sem
mensalidade). Clínica que ainda está conectada pela Z-API segue nela até
desconectar; depois volta pelo QR da Evolution. Uma instalação serve todas as clínicas: o Diop cria
a instância de cada uma sozinho e a clínica só lê o QR em Assistente IA. O
WhatsApp do celular continua funcionando. Variáveis no app do Diop:

- `EVOLUTION_URL`: endereço da Evolution, por exemplo `https://wa.diop.com.br`.
- `EVOLUTION_API_KEY`: o mesmo valor de `AUTHENTICATION_API_KEY` da Evolution.

O webhook de cada clínica (`/api/webhooks/evolution/<segredo>`) é ligado na
criação da instância. Para trocar de provedor, mude o retorno de `provedorDoPlano` em
`src/lib/planos.ts`.

### WhatsApp oficial (Meta)

Pronto no código, fora de uso hoje (reservado para a coexistência).
Um app da Meta serve todas as clínicas. Variáveis no Dokploy:

- `META_APP_SECRET`: chave secreta do app (Configurações do app → Básico).
- `META_WEBHOOK_VERIFY_TOKEN`: qualquer texto longo aleatório, o mesmo colado na Meta.

No app da Meta, WhatsApp → Configuração → Webhook: URL
`https://diop.com.br/api/webhooks/meta`, o token acima, e assinar o campo
`messages`. Cada clínica: o admin cola o ID do número, o ID da conta (WABA) e o
token do usuário do sistema; o Diop confere com a Meta e já deixa conectado.
Pela Meta só sai resposta dentro de 24 h da última mensagem do paciente:
lembrete fora disso não é enviado.

### Backup do banco

No Postgres do Dokploy, **Backups**: cadastre um destino S3 (em
**Settings → S3 Destinations**) e agende um backup diário. Backup só na própria
VPS não protege contra perda da VPS.

### Depois do primeiro deploy

O **seed é para desenvolvimento** — ele cria a Ótica Exemplo com pacientes
fictícios e senhas iguais para todo mundo, escritas neste README. Em produção,
crie só o super admin e cadastre os consultórios pela tela. No **Terminal** do
app no Dokploy:

```bash
npx tsx prisma/criarSuperAdmin.ts "Seu Nome" seu@email.com
```

O script pede a senha no terminal (ela não fica no histórico) e recusa criar um
segundo super admin por engano.

Depois entre com essa conta em **/admin** e cadastre cada consultório pela
interface: a tela devolve o recado pronto (endereço, e-mail, senha provisória e
link público) para mandar ao profissional. O dono já nasce marcado como quem
atende, então o link de agendamento funciona desde o primeiro minuto.

---

## Antes de vender para o primeiro cliente

Você vai armazenar dados de saúde de pacientes, que são **dados sensíveis** pela LGPD. Vale resolver antes:

- [ ] Trocar todos os segredos (`NEXTAUTH_SECRET`) por valores gerados aleatoriamente
- [ ] Rotina de backup automático do banco
- [ ] Política de privacidade e termos de uso
- [ ] Contrato com as clínicas definindo responsabilidades sobre os dados
- [ ] Conversar com um advogado sobre as obrigações da LGPD para dados de saúde

---

## Próximos passos

1. Tempo real de verdade na atividade recente (hoje atualiza a cada 30s via SWR; dá pra evoluir para WebSocket/SSE)
2. Impressão/PDF da receita
3. Disparo **automático** dos lembretes (hoje a tela monta a fila e a mensagem, mas quem clica em enviar é uma pessoa — automatizar exige a API oficial do WhatsApp Business)
4. Exportar relatórios em CSV/PDF
5. App mobile (React Native consumindo a mesma API)

---

## Papéis e o que cada um enxerga

A tabela de acesso mora em [`src/lib/permissoes.ts`](src/lib/permissoes.ts) e é
lida por dois lugares: o menu lateral (esconde o que a pessoa não pode abrir) e
o middleware (barra quem digita a URL na mão). Uma tabela só, para o menu nunca
prometer uma tela que vai ser negada.

| Papel | Enxerga |
|---|---|
| **Dono** | Tudo, inclusive equipe, configurações e relatórios |
| **Atendente** | Operação inteira; não administra a equipe |
| **Vendedora** | Só a Agenda — com nomes e horários reservados. Nada de prontuário, receita ou financeiro |
| **Super admin** | Caixa de chamados e o próprio perfil |

⚠️ Isso controla **navegação**. Quem protege os dados são as rotas de API, cada
uma com seu `exigirPapel()` — é por lá que os dados realmente saem. Ao criar
rota nova, o guard é obrigatório: esconder a tela sem fechar a API é teatro.

## Agenda por profissional

Quem estiver marcado como **Atende** em Equipe vira profissional: aparece no
link público, tem agenda própria e pode atender no mesmo horário que outro. A
trava contra dois agendamentos no mesmo horário é a unique
`[consultorioId, profissionalId, dataHora]` — no banco, não só na tela.

Por isso `Consulta.profissionalId` é **obrigatório**: com a coluna anulável, a
unique não valeria para linhas sem profissional (no Postgres, NULL nunca colide
com NULL) e o mesmo horário poderia ser vendido duas vezes.

## Prontuário → Receita

Os dois continuam sem repetir campo: um guarda o que foi **medido**, o outro o
que foi **prescrito**, e os números podem divergir de propósito. O que deixou de
existir foi a digitação dobrada — ao vincular a receita a um exame, a refração
encontrada entra preenchida e destacada, pronta para ajuste. A tradução está em
[`src/lib/prescricao.ts`](src/lib/prescricao.ts); por padrão ela só preenche
campo vazio, para não apagar o que já foi digitado.

## Suporte: agente e chamados

Toda conversa começa com um agente automático que **busca por palavras** na base
de [`src/lib/baseConhecimento.ts`](src/lib/baseConhecimento.ts) — não é modelo de
linguagem, e isso é deliberado: quando não encontra, ele diz que não sabe e
oferece o caminho humano, em vez de inventar. Aí a pessoa escala para chamado e
passa a falar direto com o super admin, dentro da plataforma, com o histórico
junto.

A mesma base alimenta o FAQ da tela, para o agente e a página nunca divergirem.

## Notificações

Sino do topo, alimentado por `notificar()` em
[`src/lib/notificacoes.ts`](src/lib/notificacoes.ts): agendamentos criados,
cancelados e alterados, mudanças na equipe e mensagens de suporte.

Duas decisões que valem saber ao mexer:

- **Uma linha por destinatário.** Guardar "quem já leu" de um aviso coletivo
  exigiria outra tabela e um join em toda leitura — caro demais para equipes de
  3 a 10 pessoas.
- **Notificar nunca derruba a ação principal.** Se o agendamento foi criado e o
  aviso falhou, o agendamento vale: o erro vai para o log do servidor e a vida
  segue.

O "tempo real" é uma consulta a cada 15 segundos, não um socket. Em serverless,
conexão persistente por usuário logado custa caro e cai junto com a função; para
avisos de agenda e suporte, 15 segundos é indistinguível de instantâneo.

## Foto de perfil

Guardada como data URI na coluna `usuarios.fotoUrl`, porque o projeto não tem
storage de arquivos contratado. O navegador recorta no quadrado e reduz para
256px antes de enviar, então cada foto ocupa algo em torno de 20 KB.

Ela **não** entra no token de sessão de propósito: o cookie do NextAuth
estouraria. O cabeçalho busca a foto numa chamada à parte, que o SWR mantém em
cache entre as telas.
