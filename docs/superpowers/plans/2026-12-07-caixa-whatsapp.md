# Caixa com cara de WhatsApp — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Foto do contato, apagar para todos e presença (online/digitando/visto) na tela /conversas.

**Architecture:** O servidor fala com o provedor (`src/lib/whatsappProvedor.ts`), guarda o resultado no banco e a tela só lê da API do Diop. Regras puras (prazos, quem pode apagar) ficam em `src/lib/whatsappRegras.ts` com check em `whatsappRegras.check.ts`; parsing de provedor tem check em `whatsappProvedor.check.ts` (fetch falso, padrão já usado no arquivo).

**Tech Stack:** Next.js 14 App Router, Prisma 5 (`db push` no boot), SWR, Evolution API v2.3.7, Z-API.

**Spec:** `docs/superpowers/specs/2026-12-07-caixa-whatsapp-design.md`

## Global Constraints

- Toda query com `consultorioId` no `where` (regra de `src/lib/tenant.ts`).
- Campos novos só aditivos e opcionais (o `db push` do boot não pode pedir perda de dados).
- Foto renovada quando tiver mais de 24 h; apagar só até 2 dias (48 h) após o envio e só autor `IA` ou `EQUIPE`.
- Meta não tem foto nem apagar: sem foto mostra a inicial; apagar recusa com mensagem legível.
- Nada de telefone ou texto de mensagem em `console.log`.
- Verificação de cada task: `npx tsc --noEmit -p .` limpo e `npm run check` passando.

## Review Focus

- Link de foto expirado (o WhatsApp invalida): a imagem quebra → a tela mostra a inicial (`onError`).
- Apagar pela API direto (sem a tela) mensagem do paciente, de outra clínica ou com mais de 48 h → recusado no servidor.
- Dois cliques em "Apagar" → a segunda chamada não manda de novo ao provedor (`updateMany` com `apagadaEm: null`).
- O eco do "apagar para todos" e edições/reações chegam como `messages.upsert` com `protocolMessage`/`reactionMessage` → ignorados (hoje virariam uma mensagem "[áudio ou imagem]" da equipe e tirariam a conversa da IA).
- Contato sem foto ou com foto escondida (`profilePictureUrl: null`) → grava `fotoEm` mesmo assim, para não perguntar de novo a cada 10 s.

---

### Task 1: Foto do contato

**Files:**
- Modify: `prisma/schema.prisma` (model `Paciente`: `fotoUrl String?`, `fotoEm DateTime?`)
- Modify: `src/lib/whatsappRegras.ts`, `src/lib/whatsappRegras.check.ts`
- Modify: `src/lib/whatsappProvedor.ts`, `src/lib/whatsappProvedor.check.ts`
- Modify: `src/lib/conversasServidor.ts`
- Modify: `src/lib/caixaConversas.ts`, `src/app/api/conversas/route.ts`, `src/app/api/conversas/[id]/route.ts`, `src/app/app/(sistema)/conversas/page.tsx`

**Interfaces:**
- Produces: `FOTO_VALIDA_MS = 24 * 3600_000`; `fotoVencida(fotoEm: Date | null, agora: Date): boolean` (whatsappRegras).
- Produces: `buscarFoto(i: Instancia, telefone: string): Promise<string | null>` (whatsappProvedor). Evolution: `POST chat/fetchProfilePictureUrl/{i.id}` `{ number }` → `profilePictureUrl`. Z-API: `GET profile-picture?phone=` → `link` (aceitar objeto ou array com um item). Meta: `null` sem chamar. Falha de rede/HTTP: lança `ErroProvedor` (via `falhou`).
- Produces: `renovarFotos(consultorioId: string, pacientes: { id: string; telefone: string | null; fotoEm: Date | null }[]): Promise<void>` (conversasServidor) — só os vencidos, no máximo 10 por chamada, cada um grava `fotoUrl` (pode ser null) e `fotoEm = agora`; erro de um não para os outros e não grava `fotoEm`.
- Produces: `foto: string | null` em `ResumoConversa` e `Detalhe` (caixaConversas).

- [ ] **Step 1: Checks que falham**
  - whatsappRegras.check: `fotoVencida(null, agora) === true`; com 23 h → `false`; com 25 h → `true`.
  - whatsappProvedor.check (fetch falso, instância `{ id: 'inst', token: 't', provedor: 'EVOLUTION' }` com `EVOLUTION_URL`/`EVOLUTION_API_KEY` setados): resposta `{ profilePictureUrl: 'https://pps/x.jpg' }` → `'https://pps/x.jpg'`, URL chamada termina em `/chat/fetchProfilePictureUrl/inst`, corpo `{ number: '5566999990000' }`; `{ profilePictureUrl: null }` → `null`. Z-API `{ link: 'https://z/x.jpg' }` e `[{ link: 'https://z/x.jpg' }]` → `'https://z/x.jpg'`. Meta → `null` e `chamadas.length` inalterado.
- [ ] **Step 2:** `npm run check:whatsapp && npm run check:provedor` → FAIL (funções não existem).
- [ ] **Step 3:** Implementar as três funções acima e o campo no schema; `npx prisma generate`.
- [ ] **Step 4:** API: `GET /api/conversas` seleciona `paciente.id, fotoUrl, fotoEm`, devolve `foto` e dispara `void renovarFotos(...).catch(e => console.error('[conversas] fotos', e))` sem esperar; `GET /api/conversas/[id]` devolve `foto`. `exemploConversa` e `listaExemplo` com `foto: null`.
- [ ] **Step 5:** Tela: componente local `Avatar({ nome, foto, tamanho })` em `conversas/page.tsx` — `<img alt="" referrerPolicy="no-referrer">` quando há foto, inicial quando não há ou quando `onError` disparou (estado local). Usar na lista (36 px) e no topo do `Atendimento` (40 px, ao lado do nome).
- [ ] **Step 6:** `npx tsc --noEmit -p . && npm run check` → limpo e todos passam.
- [ ] **Step 7:** Commit `Conversas: foto do contato pelo WhatsApp (Evolution e Z-API), renovada a cada 24 h`.

### Task 2: Apagar para todos

**Files:**
- Modify: `prisma/schema.prisma` (model `MensagemIA`: `apagadaEm DateTime?`, `apagadaPorId String?`)
- Modify: `src/lib/whatsappRegras.ts`, `src/lib/whatsappRegras.check.ts`
- Modify: `src/lib/whatsappProvedor.ts`, `src/lib/whatsappProvedor.check.ts`
- Create: `src/app/api/conversas/[id]/mensagens/[mensagemId]/route.ts`
- Modify: `src/lib/caixaConversas.ts`, `src/app/api/conversas/[id]/route.ts`, `src/app/app/(sistema)/conversas/page.tsx`

**Interfaces:**
- Produces: `APAGAR_ATE_MS = 48 * 3600_000`; `TEXTO_APAGADA = 'Mensagem apagada'`; `podeApagar(m: { autor: AutorMensagemIA; criadoEm: Date; idProvedor: string | null; apagadaEm: Date | null }, agora: Date): boolean` (whatsappRegras).
- Produces: `apagarParaTodos(i: Instancia, telefone: string, idProvedor: string): Promise<void>` (whatsappProvedor). Evolution: `DELETE chat/deleteMessageForEveryone/{i.id}` `{ id, remoteJid: '<E164>@s.whatsapp.net', fromMe: true }` (a função `evolution()` já aceita método; incluir `'DELETE'` no tipo se faltar). Z-API: `DELETE messages?messageId=&phone=&owner=true` (incluir `'DELETE'` no tipo de `chamar`). Meta: lança `ErroProvedor('Pela linha oficial da Meta não dá para apagar mensagem enviada.')`.
- Produces: `Mensagem` ganha `apagada?: boolean; podeApagar?: boolean` (caixaConversas).
- Consumes: `instanciaDo(consultorioId)` (conversasServidor), `registrarAuditoria`.

- [ ] **Step 1: Checks que falham**
  - `podeApagar`: EQUIPE com 1 h e `idProvedor` → `true`; IA com 47 h → `true`; EQUIPE com 49 h → `false`; PACIENTE → `false`; sem `idProvedor` → `false`; já apagada → `false`.
  - `apagarParaTodos` Evolution: método `DELETE`, URL termina em `/chat/deleteMessageForEveryone/inst`, corpo `{ id: 'M1', remoteJid: '5566999990000@s.whatsapp.net', fromMe: true }`. Z-API: URL termina em `/messages?messageId=M1&phone=5566999990000&owner=true`, método `DELETE`. Meta: rejeita com `ErroProvedor`.
  - `lerEventoEvolution`: upsert com `message: { protocolMessage: { type: 0 } }` e com `message: { reactionMessage: {} }` → `IGNORAR`.
- [ ] **Step 2:** `npm run check:whatsapp && npm run check:provedor` → FAIL.
- [ ] **Step 3:** Implementar regras, `apagarParaTodos` e o filtro de `protocolMessage`/`reactionMessage` em `lerEventoEvolution`.
- [ ] **Step 4:** Rota `DELETE /api/conversas/[id]/mensagens/[mensagemId]`: `exigirAssistente('/conversas', true)`; busca a mensagem com `{ id: mensagemId, conversaId: id, consultorioId }` e o telefone do paciente; `!podeApagar` → `ErroDeNegocio('Só dá para apagar mensagem enviada pela clínica até 2 dias depois.')`; sem instância → `ErroDeNegocio('Conecte o WhatsApp para apagar a mensagem.')`; chama `apagarParaTodos`; depois `updateMany({ where: { id, consultorioId, apagadaEm: null }, data: { apagadaEm: agora, apagadaPorId: usuarioId, texto: TEXTO_APAGADA } })`; `registrarAuditoria({ acao: 'MENSAGEM_APAGADA', entidade: 'MensagemIA', entidadeId, detalhes: <texto original>, consultorioId, usuarioId })`. Se o update achar 0 linhas, devolve `{ ok: true }` sem erro.
- [ ] **Step 5:** `GET /api/conversas/[id]` seleciona `apagadaEm, idProvedor` e devolve por mensagem `apagada: !!apagadaEm` e `podeApagar: provedor !== 'META' && podeApagar(m, agora)`.
- [ ] **Step 6:** Tela: mensagem apagada em itálico cinza com o texto `TEXTO_APAGADA`; mensagem com `podeApagar` ganha botão `Trash2` (aria-label "Apagar para todos") visível no hover/foco, com `confirm('Apagar esta mensagem para todos?')`, chamando `enviar(url + '/mensagens/' + m.id, 'DELETE')` e `atualizar()`; erro vai para o `setErro` existente.
- [ ] **Step 7:** `npx tsc --noEmit -p . && npm run check` → limpo.
- [ ] **Step 8:** Commit `Conversas: apagar para todos a mensagem da clínica (até 2 dias), com auditoria`.

### Task 3: Presença (online, digitando, visto por último) — só Evolution

Decisão do spike vem antes do código: o que a Evolution 2.3.7 entrega e como pedir.

**Files:**
- Modify: `src/lib/whatsappProvedor.ts` (`webhookEvolution` passa a incluir `'PRESENCE_UPDATE'`), `src/lib/whatsappProvedor.check.ts`
- Modify: `prisma/schema.prisma` (model `Paciente`: `presenca String?`, `presencaEm DateTime?`, `vistoEm DateTime?`, `presencaPedidaEm DateTime?`)
- Modify: `src/lib/conversasServidor.ts` (`receberEvento`), `src/app/api/conversas/[id]/route.ts`, `src/lib/caixaConversas.ts`, `src/app/app/(sistema)/conversas/page.tsx`

**Interfaces:**
- Produces: `EventoWhatsapp` ganha `{ tipo: 'PRESENCA'; telefone: string; estado: 'online' | 'digitando' | 'offline'; vistoEm: Date | null }`.
- Produces: `acompanharPresenca(i: Instancia, telefone: string): Promise<void>` (Evolution; os outros provedores não fazem nada).
- Produces: `textoPresenca(p: { presenca: string | null; presencaEm: Date | null; vistoEm: Date | null }, agora: Date, fuso: string): string | null` (whatsappRegras) — `'digitando…'` ou `'online'` se `presencaEm` tem menos de 60 s; senão `'visto por último às HH:MM'` (ou `'visto por último em DD/MM às HH:MM'` se não for hoje no fuso) quando há `vistoEm`; senão `null`.

- [ ] **Step 1 (spike, sem commit):** na VPS, com a instância `diop-ypxal14j-2db2e0`, regravar o webhook com `PRESENCE_UPDATE`, chamar `POST chat/sendPresence/{instância}` `{ number, presence: 'available', delay: 1000 }` para um número de teste do dono e ler nos logs da Evolution o formato de `presence.update` (chaves `id`, `presences[jid].lastKnownPresence`, `lastSeen`). Anotar o formato real no topo desta task. Se a Evolution não entregar presença de contato, parar e avisar o dono: a task termina aqui.
- [ ] **Step 2: Checks que falham**
  - `lerEventoEvolution` com o payload real anotado → `{ tipo: 'PRESENCA', telefone, estado, vistoEm }`; `composing` → `'digitando'`, `available` → `'online'`, `unavailable` → `'offline'`; jid de grupo → `IGNORAR`.
  - `textoPresenca`: `presencaEm` 10 s atrás com `'digitando'` → `'digitando…'`; 2 min atrás com `'online'` e `vistoEm` hoje 14:32 no fuso `America/Sao_Paulo` → `'visto por último às 14:32'`; tudo null → `null`.
- [ ] **Step 3:** Implementar parsing, `acompanharPresenca` (conforme o spike), `textoPresenca` e o caso `PRESENCA` em `receberEvento`: `updateMany` nos pacientes do consultório com o mesmo telefone (`doTelefone`), gravando `presenca`, `presencaEm = agora` e `vistoEm` quando vier.
- [ ] **Step 4:** `GET /api/conversas/[id]`: para Evolution, `void acompanharPresenca(...)` só quando `presencaPedidaEm` é null ou tem mais de 5 min, gravando `presencaPedidaEm = agora` antes de chamar (`updateMany` com essa condição, para duas abas não pedirem juntas); devolve `presenca: textoPresenca(...)`. Topo do `Atendimento` mostra `presenca` abaixo do nome quando houver.
- [ ] **Step 5:** `npx tsc --noEmit -p . && npm run check` → limpo.
- [ ] **Step 6:** Commit `Conversas: online, digitando e visto por último pela Evolution`.
