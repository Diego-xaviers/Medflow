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
 * Reservado (parceiro integrador, ainda não implementado):
 * `criarInstanciaParceiro` -> POST /instances/integrator/on-demand
 * `cancelarInstanciaParceiro` -> POST /instances/{id}/token/{token}/integrator/on-demand/cancel
 * (assinar: POST .../integrator/on-demand/subscription)
 */

import { createHmac, timingSafeEqual } from 'crypto'
import { telefoneE164 } from './whatsapp'

export { telefoneE164 }

export type Provedor = 'ZAPI' | 'META'

/** Na Meta, `id` é o phone_number_id e `token` o token do usuário do sistema. */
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
  | { tipo: 'RECEBIDA'; idProvedor: string; telefone: string; texto: string | null; deMim: boolean; nome?: string | null }
  | { tipo: 'CONECTOU'; numero: string | null }
  | { tipo: 'DESCONECTOU' }
  | { tipo: 'IGNORAR' }

const BASE = 'https://api.z-api.io/instances'

function falhou(detalhe: unknown): never {
  console.error('[whatsapp]', detalhe)
  throw new ErroProvedor()
}

async function chamar(i: Instancia, metodo: 'GET' | 'POST', caminho: string, corpo?: unknown): Promise<Response> {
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

async function lerJson(res: Response): Promise<unknown> {
  return res.json().catch(() => null)
}

export async function enviarTexto(i: Instancia, telefone: string, texto: string): Promise<{ idProvedor: string }> {
  const phone = telefoneE164(telefone)
  if (!phone) falhou('telefone inválido')
  if (i.provedor === 'META') return enviarTextoMeta(i, phone, texto)

  const corpo = objeto(await lerJson(await chamar(i, 'POST', 'send-text', { phone, message: texto })))
  const id = corpo?.messageId ?? corpo?.id
  if (typeof id !== 'string' || !id) falhou('send-text: resposta sem messageId')
  return { idProvedor: id }
}

export async function buscarQrCode(i: Instancia): Promise<string | null> {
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

export async function estaConectado(i: Instancia): Promise<{ conectado: boolean; numero: string | null }> {
  const corpo = objeto(await lerJson(await chamar(i, 'GET', 'status')))
  // shortcut: o status não traz o número conectado (só o webhook "Ao conectar"), confirmar com uma instância real
  return { conectado: corpo?.connected === true, numero: null }
}

export async function desconectar(i: Instancia): Promise<void> {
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

  const mensagem = objeto(c.text)?.message
  return {
    tipo: 'RECEBIDA',
    idProvedor: c.messageId,
    telefone: c.phone,
    texto: typeof mensagem === 'string' && mensagem ? mensagem : null,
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
        const corpoTexto = msg.type === 'text' ? objeto(msg.text)?.body
          : msg.type === 'button' ? objeto(msg.button)?.text
          : msg.type === 'interactive' ? (objeto(objeto(msg.interactive)?.button_reply)?.title ?? objeto(objeto(msg.interactive)?.list_reply)?.title)
          : null
        const nome = objeto(contatos.find((ct) => ct?.wa_id === msg.from)?.profile)?.name
        saida.push({ phoneNumberId, evento: {
          tipo: 'RECEBIDA',
          idProvedor: msg.id,
          telefone: msg.from,
          texto: typeof corpoTexto === 'string' && corpoTexto ? corpoTexto : null,
          deMim: false,
          nome: typeof nome === 'string' && nome.trim() ? nome.trim().slice(0, 80) : null,
        } })
      }
    }
  }
  return saida
}
