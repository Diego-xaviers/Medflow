/**
 * Camada do provedor de WhatsApp. É o ÚNICO arquivo do app que fala com o
 * provedor: o envio (cron), o webhook e as telas passam por aqui.
 *
 * Endpoints (developer.z-api.io, índice em /llms.txt), base
 * `https://api.z-api.io/instances/{id}/token/{token}/`:
 *   POST send-text  { phone, message } -> { zaapId, messageId, id }
 *   GET  qr-code/image                 -> QR em base64
 *   GET  status                        -> { connected, error, smartphoneConnected }
 *   GET  disconnect                    -> { value: true }
 *
 * O header `Client-Token` é o segredo da conta (ZAPI_CLIENT_TOKEN).
 * A clínica nunca vê o nome do provedor: a mensagem de `ErroProvedor` é
 * genérica e o detalhe vai só para o log do servidor.
 *
 * Meta (API oficial, só no Pro + IA), base `https://graph.facebook.com/{VERSAO}/`:
 *   POST {phoneNumberId}/messages        { messaging_product, to, type: 'text', text } -> { messages: [{ id }] }
 *   GET  {phoneNumberId}?fields=display_phone_number -> confere token e número
 *   POST {wabaId}/subscribed_apps         -> liga o webhook do app à conta da clínica
 * Webhook único (/api/webhooks/meta), assinado com META_APP_SECRET; a clínica sai do phone_number_id.
 *
 * Evolution API v2 (Pro + IA, instalada na nossa VPS), base EVOLUTION_URL, header `apikey`:
 *   POST   instance/create              { instanceName, integration: 'WHATSAPP-BAILEYS', webhook } -> { hash }  (só a chave global)
 *   GET    instance/connect/{nome}      -> { base64, code } ou, já conectada, { instance: { state: 'open' } }
 *   GET    instance/connectionState/{nome} -> { instance: { state: 'open' | 'connecting' | 'close' } }
 *   POST   message/sendText/{nome}      { number, text } -> { key: { id } }
 *   POST   webhook/set/{nome}           { webhook } -> regrava a URL e os eventos
 *   DELETE instance/logout/{nome} e instance/delete/{nome}
 * Rotas com {nome} aceitam a chave global ou o token da instância (o `hash`). Webhook por clínica,
 * com o segredo na URL; eventos `messages.upsert` e `connection.update`.
 *
 * Reservado (parceiro integrador, ainda não implementado):
 * `criarInstanciaParceiro` -> POST /instances/integrator/on-demand
 * `cancelarInstanciaParceiro` -> POST /instances/{id}/token/{token}/integrator/on-demand/cancel
 * (assinar: POST .../integrator/on-demand/subscription)
 */

import { createHmac, timingSafeEqual } from 'crypto'
import { telefoneE164 } from './whatsapp'

export { telefoneE164 }

export type Provedor = 'ZAPI' | 'META' | 'EVOLUTION'

/** Na Meta, `id` é o phone_number_id e `token` o token do usuário do sistema. Na Evolution, o nome e o token da instância. */
export interface Instancia {
  id: string
  token: string
  provedor?: Provedor
}

export class ErroProvedor extends Error {
  constructor(mensagem = 'O WhatsApp não respondeu. Tente de novo em instantes.') {
    super(mensagem)
    this.name = 'ErroProvedor'
  }
}

/** Meta: passou a janela de 24 h desde a última mensagem do paciente; texto livre não sai mais. */
export class ErroForaDaJanela extends ErroProvedor {
  constructor() {
    super('Passaram 24 h desde a última mensagem do paciente. Pela linha oficial só dá para responder dentro desse prazo.')
    this.name = 'ErroForaDaJanela'
  }
}

export type EventoWhatsapp =
  | { tipo: 'RECEBIDA'; idProvedor: string; telefone: string; texto: string | null; deMim: boolean; nome?: string | null; midia?: string }
  | { tipo: 'CONECTOU'; numero: string | null }
  | { tipo: 'DESCONECTOU' }
  | { tipo: 'IGNORAR' }

const BASE = 'https://api.z-api.io/instances'

function falhou(detalhe: unknown): never {
  console.error('[whatsapp]', detalhe)
  throw new ErroProvedor()
}

async function chamar(i: Instancia, metodo: 'GET' | 'POST' | 'DELETE', caminho: string, corpo?: unknown): Promise<Response> {
  const clientToken = process.env.ZAPI_CLIENT_TOKEN
  if (!clientToken) falhou('ZAPI_CLIENT_TOKEN ausente')

  let res: Response
  try {
    res = await fetch(`${BASE}/${i.id}/token/${i.token}/${caminho}`, {
      method: metodo,
      headers: { 'Client-Token': clientToken, 'Content-Type': 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(15_000),
    })
  } catch (e) {
    falhou(`${caminho}: ${e instanceof Error ? e.message : e}`)
  }
  if (!res.ok) falhou(`${caminho}: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`)
  return res
}

const objeto = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null

/** Campo de mídia → nome na conversa. Os nomes mudam por provedor (Z-API, Meta, Baileys/Evolution). */
const MIDIAS: Record<string, string> = {
  image: 'imagem', imageMessage: 'imagem', video: 'vídeo', videoMessage: 'vídeo', ptvMessage: 'vídeo',
  audio: 'áudio', audioMessage: 'áudio', sticker: 'figurinha', stickerMessage: 'figurinha',
  document: 'documento', documentMessage: 'documento',
  location: 'localização', locationMessage: 'localização', liveLocationMessage: 'localização',
  contact: 'contato', contacts: 'contato', contactMessage: 'contato', contactsArrayMessage: 'contato',
}

/** Mídia da mensagem e a legenda dela, se houver. */
function midiaDe(m: Record<string, unknown> | null): { midia?: string; legenda: string | null } {
  const chave = Object.keys(m ?? {}).find((k) => k in MIDIAS)
  const legenda = chave ? objeto(m?.[chave])?.caption : null
  return { ...(chave && { midia: MIDIAS[chave] }), legenda: typeof legenda === 'string' && legenda.trim() ? legenda : null }
}

/** O que aparece na conversa: "[imagem] legenda", só o texto, ou um aviso de que veio sem texto. */
export function textoParaGravar(ev: { texto: string | null; midia?: string }): string {
  if (!ev.midia) return ev.texto ?? '[mensagem sem texto]'
  return ev.texto ? `[${ev.midia}] ${ev.texto}` : `[${ev.midia}]`
}

async function lerJson(res: Response): Promise<unknown> {
  return res.json().catch(() => null)
}

/** `digitandoMs`: tempo de "digitando…" antes de a mensagem sair (Evolution e Z-API; a Meta ignora). */
export async function enviarTexto(i: Instancia, telefone: string, texto: string, digitandoMs = 0): Promise<{ idProvedor: string }> {
  const phone = telefoneE164(telefone)
  if (!phone) falhou('telefone inválido')
  if (i.provedor === 'META') return enviarTextoMeta(i, phone, texto)
  if (i.provedor === 'EVOLUTION') {
    const corpo = objeto(await evolution('POST', `message/sendText/${encodeURIComponent(i.id)}`, { number: phone, text: texto, ...(digitandoMs > 0 && { delay: digitandoMs }) }, i.token))
    const id = objeto(corpo?.key)?.id
    if (typeof id !== 'string' || !id) falhou('evolution sendText: resposta sem key.id')
    return { idProvedor: id }
  }

  const corpo = objeto(await lerJson(await chamar(i, 'POST', 'send-text', {
    phone, message: texto, ...(digitandoMs > 0 && { delayTyping: Math.min(15, Math.max(1, Math.round(digitandoMs / 1000))) }),
  })))
  const id = corpo?.messageId ?? corpo?.id
  if (typeof id !== 'string' || !id) falhou('send-text: resposta sem messageId')
  return { idProvedor: id }
}

export async function buscarQrCode(i: Instancia): Promise<string | null> {
  if (i.provedor === 'EVOLUTION') {
    const corpo = objeto(await evolution('GET', `instance/connect/${encodeURIComponent(i.id)}`, undefined, i.token))
    const base64 = corpo?.base64 ?? objeto(corpo?.qrcode)?.base64
    if (typeof base64 !== 'string' || !base64) return null
    return base64.startsWith('data:') ? base64 : `data:image/png;base64,${base64}`
  }
  const bruto = (await (await chamar(i, 'GET', 'qr-code/image')).text()).trim()

  // shortcut: formato do QR não confirmado (docs só dizem "imagem base64"), confirmar com uma instância real
  let valor: unknown = bruto
  try {
    valor = JSON.parse(bruto)
  } catch {}
  const o = objeto(valor)
  if (o) {
    if (o.connected === true) return null
    valor = o.value
  }
  if (typeof valor !== 'string' || !valor) return null
  return valor.startsWith('data:') ? valor : `data:image/png;base64,${valor}`
}

/** Link da foto de perfil do contato; `null` sem foto, foto escondida ou Meta (que não fornece). */
export async function buscarFoto(i: Instancia, telefone: string): Promise<string | null> {
  const phone = telefoneE164(telefone)
  if (!phone || i.provedor === 'META') return null
  let corpo: Record<string, unknown> | null
  if (i.provedor === 'EVOLUTION') {
    corpo = objeto(await evolution('POST', `chat/fetchProfilePictureUrl/${encodeURIComponent(i.id)}`, { number: phone }, i.token))
  } else {
    const z = await lerJson(await chamar(i, 'GET', `profile-picture?phone=${phone}`))
    corpo = objeto(Array.isArray(z) ? z[0] : z)
  }
  const url = corpo?.profilePictureUrl ?? corpo?.link
  return typeof url === 'string' && url.startsWith('https://') ? url : null
}

/** "Apagar para todos" de uma mensagem que a clínica enviou. */
export async function apagarParaTodos(i: Instancia, telefone: string, idProvedor: string): Promise<void> {
  if (i.provedor === 'META') throw new ErroProvedor('Pela linha oficial da Meta não dá para apagar mensagem enviada.')
  const phone = telefoneE164(telefone)
  if (!phone) falhou('telefone inválido')
  if (i.provedor === 'EVOLUTION') {
    await evolution('DELETE', `chat/deleteMessageForEveryone/${encodeURIComponent(i.id)}`, { id: idProvedor, remoteJid: `${phone}@s.whatsapp.net`, fromMe: true }, i.token)
    return
  }
  await chamar(i, 'DELETE', `messages?messageId=${encodeURIComponent(idProvedor)}&phone=${phone}&owner=true`)
}

export async function estaConectado(i: Instancia): Promise<{ conectado: boolean; numero: string | null }> {
  if (i.provedor === 'EVOLUTION') {
    const corpo = objeto(await evolution('GET', `instance/connectionState/${encodeURIComponent(i.id)}`, undefined, i.token))
    // O número chega pelo webhook connection.update (wuid).
    return { conectado: objeto(corpo?.instance)?.state === 'open', numero: null }
  }
  const corpo = objeto(await lerJson(await chamar(i, 'GET', 'status')))
  // shortcut: o status não traz o número conectado (só o webhook "Ao conectar"), confirmar com uma instância real
  return { conectado: corpo?.connected === true, numero: null }
}

export async function desconectar(i: Instancia): Promise<void> {
  if (i.provedor === 'EVOLUTION') {
    await evolution('DELETE', `instance/logout/${encodeURIComponent(i.id)}`, undefined, i.token)
    return
  }
  await chamar(i, 'GET', 'disconnect')
}

/** Nunca lança: qualquer formato inesperado vira IGNORAR. */
export function lerEvento(corpo: unknown): EventoWhatsapp {
  const ignorar: EventoWhatsapp = { tipo: 'IGNORAR' }
  const c = objeto(corpo)
  if (!c) return ignorar

  if (c.type === 'ConnectedCallback') {
    if (c.connected !== true) return ignorar
    return { tipo: 'CONECTOU', numero: typeof c.phone === 'string' && c.phone ? c.phone : null }
  }
  if (c.type === 'DisconnectedCallback') return { tipo: 'DESCONECTOU' }

  if (c.type !== 'ReceivedCallback') return ignorar
  if (c.isGroup === true || c.isNewsletter === true || c.isStatusReply === true || c.broadcast === true) return ignorar
  if (typeof c.messageId !== 'string' || !c.messageId || typeof c.phone !== 'string' || !c.phone) return ignorar
  // Reação, aviso do sistema (chamada perdida…) e "aguardando mensagem" não são conversa.
  if (c.reaction || c.notification || c.waitingMessage === true) return ignorar

  const { midia, legenda } = midiaDe(c)
  const mensagem = objeto(c.text)?.message ?? objeto(c.buttonsResponseMessage)?.message ?? objeto(c.listResponseMessage)?.title ?? legenda
  return {
    tipo: 'RECEBIDA',
    idProvedor: c.messageId,
    telefone: c.phone,
    texto: typeof mensagem === 'string' && mensagem ? mensagem : null,
    ...(midia && { midia }),
    deMim: c.fromMe === true,
    // Nome do perfil no WhatsApp: só para batizar o lead novo, a IA confirma o nome na conversa.
    nome: typeof c.senderName === 'string' && c.senderName.trim() ? c.senderName.trim().slice(0, 80) : null,
  }
}

// ---------------------------------------------------------------------------
// Meta (API oficial do WhatsApp Cloud)
// ---------------------------------------------------------------------------

const GRAPH = 'https://graph.facebook.com/v27.0'
/** Códigos da Meta para "fora da janela de 24 h". */
const FORA_DA_JANELA = new Set([131047, 131026])

async function graph(token: string, metodo: 'GET' | 'POST', caminho: string, corpo?: unknown): Promise<unknown> {
  let res: Response
  try {
    res = await fetch(`${GRAPH}/${caminho}`, {
      method: metodo,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(15_000),
    })
  } catch (e) {
    falhou(`meta ${caminho.split('?')[0]}: ${e instanceof Error ? e.message : e}`)
  }
  const json = await lerJson(res)
  if (!res.ok) {
    const erro = objeto(objeto(json)?.error)
    if (typeof erro?.code === 'number' && FORA_DA_JANELA.has(erro.code)) throw new ErroForaDaJanela()
    falhou(`meta ${caminho.split('?')[0]}: HTTP ${res.status} ${JSON.stringify(erro ?? json).slice(0, 300)}`)
  }
  return json
}

async function enviarTextoMeta(i: Instancia, phone: string, texto: string): Promise<{ idProvedor: string }> {
  const corpo = objeto(await graph(i.token, 'POST', `${encodeURIComponent(i.id)}/messages`, {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: phone, type: 'text', text: { body: texto, preview_url: false },
  }))
  const id = objeto(Array.isArray(corpo?.messages) ? corpo.messages[0] : null)?.id
  if (typeof id !== 'string' || !id) falhou('meta messages: resposta sem id')
  return { idProvedor: id }
}

/** Confere o token e o número; liga o webhook do app à conta (WABA) da clínica. */
export async function ligarNumeroMeta(phoneNumberId: string, wabaId: string, token: string): Promise<{ numero: string | null }> {
  const n = objeto(await graph(token, 'GET', `${encodeURIComponent(phoneNumberId)}?fields=display_phone_number`))
  await graph(token, 'POST', `${encodeURIComponent(wabaId)}/subscribed_apps`)
  const numero = typeof n?.display_phone_number === 'string' ? n.display_phone_number.replace(/\D/g, '') : ''
  return { numero: numero || null }
}

/** X-Hub-Signature-256 = "sha256=" + HMAC do corpo cru com o segredo do app. */
export function assinaturaMetaValida(corpoCru: string, cabecalho: string | null, segredo: string | undefined): boolean {
  if (!segredo || !cabecalho?.startsWith('sha256=')) return false
  const esperado = Buffer.from(createHmac('sha256', segredo).update(corpoCru, 'utf8').digest('hex'))
  const recebido = Buffer.from(cabecalho.slice(7))
  return esperado.length === recebido.length && timingSafeEqual(esperado, recebido)
}

/** Nunca lança. Um POST da Meta pode trazer várias mensagens de vários números; status de entrega é ignorado. */
export function lerEventosMeta(corpo: unknown): { phoneNumberId: string; evento: EventoWhatsapp }[] {
  const saida: { phoneNumberId: string; evento: EventoWhatsapp }[] = []
  const c = objeto(corpo)
  if (c?.object !== 'whatsapp_business_account' || !Array.isArray(c.entry)) return saida
  for (const entrada of c.entry) {
    const mudancas = objeto(entrada)?.changes
    if (!Array.isArray(mudancas)) continue
    for (const m of mudancas) {
      const v = objeto(objeto(m)?.value)
      const phoneNumberId = objeto(v?.metadata)?.phone_number_id
      if (objeto(m)?.field !== 'messages' || typeof phoneNumberId !== 'string' || !Array.isArray(v?.messages)) continue
      const contatos = Array.isArray(v?.contacts) ? v.contacts.map(objeto) : []
      for (const bruto of v.messages) {
        const msg = objeto(bruto)
        if (typeof msg?.id !== 'string' || !msg.id || typeof msg.from !== 'string' || !msg.from) continue
        if (msg.type === 'reaction' || msg.type === 'system') continue
        const { midia, legenda } = midiaDe(typeof msg.type === 'string' ? { [msg.type]: msg[msg.type] } : null)
        const corpoTexto = msg.type === 'text' ? objeto(msg.text)?.body
          : msg.type === 'button' ? objeto(msg.button)?.text
          : msg.type === 'interactive' ? (objeto(objeto(msg.interactive)?.button_reply)?.title ?? objeto(objeto(msg.interactive)?.list_reply)?.title)
          : legenda
        const nome = objeto(contatos.find((ct) => ct?.wa_id === msg.from)?.profile)?.name
        saida.push({ phoneNumberId, evento: {
          tipo: 'RECEBIDA',
          idProvedor: msg.id,
          telefone: msg.from,
          texto: typeof corpoTexto === 'string' && corpoTexto ? corpoTexto : null,
          ...(midia && { midia }),
          deMim: false,
          nome: typeof nome === 'string' && nome.trim() ? nome.trim().slice(0, 80) : null,
        } })
      }
    }
  }
  return saida
}

// ---------------------------------------------------------------------------
// Evolution API (WhatsApp por QR code, instalada na nossa VPS)
// ---------------------------------------------------------------------------

/** Sem `chave`, usa a global (EVOLUTION_API_KEY): só ela cria e apaga instâncias. */
async function evolution(metodo: 'GET' | 'POST' | 'DELETE', caminho: string, corpo?: unknown, chave?: string): Promise<unknown> {
  const base = process.env.EVOLUTION_URL?.trim().replace(/\/+$/, '')
  // Colada no painel pode vir com espaço ou aspas: a Evolution responde 401.
  const apikey = chave || process.env.EVOLUTION_API_KEY?.trim().replace(/^['"]|['"]$/g, '')
  if (!base || !apikey) falhou('EVOLUTION_URL ou EVOLUTION_API_KEY ausente')
  let res: Response
  try {
    res = await fetch(`${base}/${caminho}`, {
      method: metodo,
      headers: { apikey, 'Content-Type': 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(20_000),
    })
  } catch (e) {
    falhou(`evolution ${caminho}: ${e instanceof Error ? e.message : e}`)
  }
  if (!res.ok) falhou(`evolution ${caminho}: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`)
  return lerJson(res)
}

const webhookEvolution = (url: string) =>
  ({ enabled: true, url, byEvents: false, base64: false, events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'] })

/** Cria a instância já com o webhook da clínica. Devolve o token dela (o `hash`). */
export async function criarInstanciaEvolution(nome: string, urlWebhook: string): Promise<string> {
  const corpo = objeto(await evolution('POST', 'instance/create', {
    instanceName: nome,
    integration: 'WHATSAPP-BAILEYS',
    qrcode: false,
    webhook: webhookEvolution(urlWebhook),
  }))
  const hash = corpo?.hash
  if (typeof hash !== 'string' || !hash) falhou('evolution instance/create: resposta sem hash')
  return hash
}

/** Regrava o webhook da instância: conserta URL antiga (domínio trocado) ou evento desligado. */
export async function definirWebhookEvolution(nome: string, urlWebhook: string): Promise<void> {
  await evolution('POST', `webhook/set/${encodeURIComponent(nome)}`, { webhook: webhookEvolution(urlWebhook) })
}

/** Some com a instância na VPS (desconecta antes, se preciso). */
export async function apagarInstanciaEvolution(nome: string): Promise<void> {
  await evolution('DELETE', `instance/delete/${encodeURIComponent(nome)}`)
}

/** Nunca lança: qualquer formato inesperado vira IGNORAR. */
export function lerEventoEvolution(corpo: unknown): EventoWhatsapp {
  const ignorar: EventoWhatsapp = { tipo: 'IGNORAR' }
  const c = objeto(corpo)
  const dados = objeto(c?.data)
  if (!c || !dados) return ignorar

  if (c.event === 'connection.update') {
    if (dados.state === 'open') {
      const numero = typeof dados.wuid === 'string' ? dados.wuid.split('@')[0].replace(/\D/g, '') : ''
      return { tipo: 'CONECTOU', numero: numero || null }
    }
    // 'connecting' é transitório; 'close' sem reconexão e 'refused' (QR expirou) derrubam.
    return dados.state === 'close' || dados.state === 'refused' ? { tipo: 'DESCONECTOU' } : ignorar
  }

  if (c.event !== 'messages.upsert') return ignorar
  const chave = objeto(dados.key)
  const id = chave?.id
  // Contato em @lid (endereçamento novo do WhatsApp): o número vem em remoteJidAlt (Baileys 7),
  // participantAlt (Evolution 2.3.7) ou senderPn (antes).
  const principal = chave?.remoteJid
  const jid = (typeof principal === 'string' && principal.endsWith('@lid')
    ? [chave?.remoteJidAlt, chave?.participantAlt, chave?.senderPn, dados.senderPn]
    : [principal]
  ).find((j): j is string => typeof j === 'string' && j.endsWith('@s.whatsapp.net'))
  // Só conversa individual com número de telefone: grupo, status, canal e @lid sem número ficam de fora.
  if (!jid || typeof id !== 'string' || !id) return ignorar
  const telefone = jid.split('@')[0].replace(/\D/g, '')
  if (!telefone) return ignorar

  let msg = objeto(dados.message)
  // Mensagem temporária, de visualização única, editada ou documento com legenda vêm num envelope.
  for (let i = 0; i < 3 && msg; i++) {
    const dentro = objeto(objeto(msg.ephemeralMessage ?? msg.viewOnceMessage ?? msg.viewOnceMessageV2 ?? msg.viewOnceMessageV2Extension
      ?? msg.documentWithCaptionMessage ?? msg.editedMessage)?.message)
    if (!dentro) break
    msg = dentro
  }
  // Sem conteúdo (ainda não decifrada: a versão legível chega depois com o mesmo id),
  // apagar para todos, edição e reação: não são conversa nova.
  if (!msg || msg.protocolMessage || msg.reactionMessage) return ignorar
  const { midia, legenda } = midiaDe(msg)
  const texto = msg.conversation ?? objeto(msg.extendedTextMessage)?.text ?? objeto(msg.buttonsResponseMessage)?.selectedDisplayText
    ?? objeto(msg.templateButtonReplyMessage)?.selectedDisplayText ?? objeto(msg.listResponseMessage)?.title ?? legenda
  const nome = dados.pushName
  return {
    tipo: 'RECEBIDA',
    idProvedor: id,
    telefone,
    texto: typeof texto === 'string' && texto ? texto : null,
    ...(midia && { midia }),
    deMim: chave?.fromMe === true,
    nome: typeof nome === 'string' && nome.trim() ? nome.trim().slice(0, 80) : null,
  }
}
