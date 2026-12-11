/**
 * Check da camada do provedor de WhatsApp. Rode com `npm run check:provedor`.
 *
 * As fixtures abaixo seguem os corpos de exemplo da documentação do provedor
 * (webhooks "Ao receber", "Ao conectar" e "Ao desconectar"), só com os campos
 * que a leitura usa. Se o provedor mudar o formato, o app para de ouvir
 * pacientes sem aviso: é isso que este check protege.
 */

import assert from 'node:assert/strict'
import {
  apagarParaTodos,
  buscarFoto,
  buscarQrCode,
  desconectar,
  enviarTexto,
  assinaturaMetaValida,
  ErroForaDaJanela,
  ErroProvedor,
  estaConectado,
  lerEventosMeta,
  lerEventoEvolution,
  ligarNumeroMeta,
  lerEvento,
  telefoneE164,
  textoParaGravar,
} from './whatsappProvedor'

const base = {
  isStatusReply: false,
  isGroup: false,
  isNewsletter: false,
  instanceId: 'A20DA9C0183A2D35A260F53F5D2B9244',
  messageId: 'A20DA9C0183A2D35A260F53F5D2B9244',
  phone: '5544999999999',
  fromMe: false,
  momment: 1632228638000,
  status: 'RECEIVED',
  broadcast: false,
  type: 'ReceivedCallback',
}
const texto = { ...base, text: { message: 'teste' } }
const audio = { ...base, audio: { mimeType: 'audio/ogg; codecs=opus', audioUrl: 'https://' } }
const imagem = { ...base, image: { mimeType: 'image/jpeg', imageUrl: 'https://', caption: '' } }
const conectou = { type: 'ConnectedCallback', connected: true, momment: 26151515154, instanceId: 'instance.id', phone: '5544999999999' }
const desconectou = { momment: 1580163342, error: 'Device has been disconnected', disconnected: true, type: 'DisconnectedCallback', instanceId: 'instance.id' }

// texto recebido
assert.deepEqual(lerEvento(texto), {
  tipo: 'RECEBIDA', idProvedor: base.messageId, telefone: '5544999999999', texto: 'teste', deMim: false, nome: null,
})
// mesma mensagem enviada por nós
const eu = lerEvento({ ...texto, fromMe: true })
assert.equal(eu.tipo === 'RECEBIDA' && eu.deMim, true)
// grupo, canal, resposta de status, lista de transmissão
assert.deepEqual(lerEvento({ ...texto, isGroup: true }), { tipo: 'IGNORAR' })
assert.deepEqual(lerEvento({ ...texto, isNewsletter: true }), { tipo: 'IGNORAR' })
assert.deepEqual(lerEvento({ ...texto, isStatusReply: true }), { tipo: 'IGNORAR' })
assert.deepEqual(lerEvento({ ...texto, broadcast: true }), { tipo: 'IGNORAR' })
// mídia sem texto
for (const m of [audio, imagem]) {
  const e = lerEvento(m)
  assert.equal(e.tipo === 'RECEBIDA' && e.texto, null)
  assert.equal(e.tipo, 'RECEBIDA')
}
// legenda, botão, lista e o que não é conversa
assert.deepEqual([(lerEvento({ ...base, image: { caption: 'exame' } }) as any).texto, (lerEvento(imagem) as any).midia], ['exame', 'imagem'])
assert.equal((lerEvento({ ...base, buttonsResponseMessage: { buttonId: '1', message: 'Sim' } }) as any).texto, 'Sim')
assert.equal((lerEvento({ ...base, listResponseMessage: { title: 'Terça' } }) as any).texto, 'Terça')
for (const extra of [{ reaction: { value: '👍' } }, { notification: 'CALL_MISSED_VOICE' }, { waitingMessage: true }]) {
  assert.deepEqual(lerEvento({ ...base, ...extra }), { tipo: 'IGNORAR' })
}
// callback de status de mensagem não é mensagem
assert.deepEqual(lerEvento({ ...base, type: 'MessageStatusCallback' }), { tipo: 'IGNORAR' })
// sem id ou telefone
assert.deepEqual(lerEvento({ ...texto, messageId: undefined }), { tipo: 'IGNORAR' })
assert.deepEqual(lerEvento({ ...texto, phone: 5544 }), { tipo: 'IGNORAR' })
// conexão
assert.deepEqual(lerEvento(conectou), { tipo: 'CONECTOU', numero: '5544999999999' })
assert.deepEqual(lerEvento({ ...conectou, phone: undefined }), { tipo: 'CONECTOU', numero: null })
assert.deepEqual(lerEvento({ ...conectou, connected: false }), { tipo: 'IGNORAR' })
assert.deepEqual(lerEvento(desconectou), { tipo: 'DESCONECTOU' })
// lixo nunca lança
for (const lixo of [{}, null, undefined, 'texto', 42, []]) {
  assert.deepEqual(lerEvento(lixo), { tipo: 'IGNORAR' })
}
// text que não é objeto vira "sem texto", não erro
assert.deepEqual(lerEvento({ ...base, text: 'x' }), {
  tipo: 'RECEBIDA', idProvedor: base.messageId, telefone: base.phone, texto: null, deMim: false, nome: null,
})

// telefone
assert.equal(telefoneE164('(92) 99999-0000'), '5592999990000')
assert.equal(telefoneE164('+55 92 99999-0000'), '5592999990000')
assert.equal(telefoneE164('123'), null)
assert.equal(telefoneE164(''), null)

// HTTP (fetch simulado)
const inst = { id: 'ID1', token: 'TK1' }
const chamadas: { url: string; init: RequestInit }[] = []
function falso(resposta: () => Response) {
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    chamadas.push({ url, init })
    return resposta()
  }) as typeof fetch
}
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status })

async function main() {
  // sem segredo da conta: falha antes de chamar o provedor
  delete process.env.ZAPI_CLIENT_TOKEN
  const silencio = console.error
  console.error = () => {}
  falso(() => json({}))
  await assert.rejects(enviarTexto(inst, '92999990000', 'oi'), ErroProvedor)
  assert.equal(chamadas.length, 0)
  console.error = silencio

  process.env.ZAPI_CLIENT_TOKEN = 'conta'
  falso(() => json({ zaapId: 'z', messageId: 'M1', id: 'M1' }))
  assert.deepEqual(await enviarTexto(inst, '(92) 99999-0000', 'oi'), { idProvedor: 'M1' })
  assert.equal(chamadas[0].url, 'https://api.z-api.io/instances/ID1/token/TK1/send-text')
  assert.equal(chamadas[0].init.method, 'POST')
  assert.equal((chamadas[0].init.headers as Record<string, string>)['Client-Token'], 'conta')
  assert.deepEqual(JSON.parse(String(chamadas[0].init.body)), { phone: '5592999990000', message: 'oi' })
  falso(() => json({ messageId: 'M2' }))
  await enviarTexto(inst, '92999990000', 'oi', 4200)
  assert.deepEqual(JSON.parse(String(chamadas[chamadas.length - 1].init.body)), { phone: '5592999990000', message: 'oi', delayTyping: 4 }, 'digitando… em segundos')

  // telefone inválido, HTTP erro, resposta sem id e rede caída: ErroProvedor sem "Z-API" na mensagem
  console.error = () => {}
  const falhas: (() => Promise<unknown>)[] = [
    async () => enviarTexto(inst, '123', 'oi'),
    async () => { falso(() => json({ error: 'x' }, 500)); return enviarTexto(inst, '92999990000', 'oi') },
    async () => { falso(() => json({})); return enviarTexto(inst, '92999990000', 'oi') },
    async () => { globalThis.fetch = (async () => { throw new Error('rede') }) as typeof fetch; return enviarTexto(inst, '92999990000', 'oi') },
  ]
  for (const f of falhas) {
    await assert.rejects(f(), (e: unknown) => e instanceof ErroProvedor && !/z-api/i.test(e.message))
  }
  console.error = silencio

  // QR: data URI, ou null se já conectado
  falso(() => new Response(JSON.stringify('data:image/png;base64,AAA')))
  assert.equal(await buscarQrCode(inst), 'data:image/png;base64,AAA')
  falso(() => new Response('AAA'))
  assert.equal(await buscarQrCode(inst), 'data:image/png;base64,AAA')
  falso(() => json({ connected: true }))
  assert.equal(await buscarQrCode(inst), null)

  falso(() => json({ connected: true, error: 'You are already connected', smartphoneConnected: true }))
  assert.deepEqual(await estaConectado(inst), { conectado: true, numero: null })
  falso(() => json({ connected: false, error: 'You are not connected' }))
  assert.equal((await estaConectado(inst)).conectado, false)

  falso(() => json({ value: true }))
  await desconectar(inst)
  assert.match(chamadas[chamadas.length - 1].url, /\/disconnect$/)

  // --- Meta (API oficial). Corpo no formato do webhook "messages" da documentação da Meta.
  const meta = { id: '1234567890', token: 'TKM', provedor: 'META' as const }
  falso(() => json({ messaging_product: 'whatsapp', contacts: [{ wa_id: '5592999990000' }], messages: [{ id: 'wamid.X' }] }))
  assert.deepEqual(await enviarTexto(meta, '(92) 99999-0000', 'oi'), { idProvedor: 'wamid.X' })
  const ultima = chamadas[chamadas.length - 1]
  assert.equal(ultima.url, 'https://graph.facebook.com/v27.0/1234567890/messages')
  assert.equal((ultima.init.headers as Record<string, string>).Authorization, 'Bearer TKM')
  assert.deepEqual(JSON.parse(String(ultima.init.body)), {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: '5592999990000', type: 'text', text: { body: 'oi', preview_url: false },
  })
  // fora da janela de 24 h vira erro próprio; outros erros, ErroProvedor genérico
  console.error = () => {}
  falso(() => json({ error: { message: 'Re-engagement message', code: 131047 } }, 400))
  await assert.rejects(enviarTexto(meta, '92999990000', 'oi'), ErroForaDaJanela)
  falso(() => json({ error: { message: 'Invalid OAuth', code: 190 } }, 401))
  await assert.rejects(enviarTexto(meta, '92999990000', 'oi'), (e: unknown) => e instanceof ErroProvedor && !(e instanceof ErroForaDaJanela) && !/meta|oauth/i.test(e.message))
  console.error = silencio

  falso(() => json({ display_phone_number: '+55 92 99999-0000', id: '1234567890' }))
  assert.deepEqual(await ligarNumeroMeta('1234567890', '999', 'TKM'), { numero: '5592999990000' })
  assert.match(chamadas[chamadas.length - 1].url, /\/999\/subscribed_apps$/)

  const webhook = {
    object: 'whatsapp_business_account',
    entry: [{ id: '999', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '5592999990000', phone_number_id: '1234567890' },
      contacts: [{ profile: { name: ' Ana Souza ' }, wa_id: '5592988887777' }],
      messages: [
        { from: '5592988887777', id: 'wamid.A', timestamp: '1700000000', type: 'text', text: { body: 'Quero marcar' } },
        { from: '5592988887777', id: 'wamid.B', timestamp: '1700000001', type: 'audio', audio: { id: 'm1' } },
      ],
    } }] }],
  }
  assert.deepEqual(lerEventosMeta(webhook), [
    { phoneNumberId: '1234567890', evento: { tipo: 'RECEBIDA', idProvedor: 'wamid.A', telefone: '5592988887777', texto: 'Quero marcar', deMim: false, nome: 'Ana Souza' } },
    { phoneNumberId: '1234567890', evento: { tipo: 'RECEBIDA', idProvedor: 'wamid.B', telefone: '5592988887777', texto: null, midia: 'áudio', deMim: false, nome: 'Ana Souza' } },
  ])
  const meta1 = (m: object) => lerEventosMeta({ ...webhook, entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1' }, messages: [{ from: '559', id: 'w', ...m }] } }] }] })
  assert.deepEqual((meta1({ type: 'image', image: { caption: 'exame' } })[0].evento as any), { tipo: 'RECEBIDA', idProvedor: 'w', telefone: '559', texto: 'exame', midia: 'imagem', deMim: false, nome: null })
  assert.deepEqual(meta1({ type: 'reaction', reaction: { emoji: '👍' } }), [])
  // status de entrega e lixo: nada
  assert.deepEqual(lerEventosMeta({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1' }, statuses: [{ id: 'x' }] } }] }] }), [])
  assert.deepEqual(lerEventosMeta(null), [])
  assert.deepEqual(lerEventosMeta({ object: 'page', entry: [] }), [])

  // assinatura do webhook
  const { createHmac } = await import('node:crypto')
  const cru = JSON.stringify(webhook)
  const assinatura = 'sha256=' + createHmac('sha256', 'segredo').update(cru).digest('hex')
  assert.equal(assinaturaMetaValida(cru, assinatura, 'segredo'), true)
  assert.equal(assinaturaMetaValida(cru + ' ', assinatura, 'segredo'), false)
  assert.equal(assinaturaMetaValida(cru, assinatura, undefined), false)
  assert.equal(assinaturaMetaValida(cru, null, 'segredo'), false)

  // Evolution: envelope { event, instance, data } do webhook (código-fonte v2.3).
  const upsert = (key: object, extra: object = {}) => ({ event: 'messages.upsert', instance: 'diop-x', data: { key, pushName: ' Ana ', message: { conversation: 'Quero marcar' }, ...extra } })
  assert.deepEqual(lerEventoEvolution(upsert({ remoteJid: '5566999990000@s.whatsapp.net', fromMe: false, id: 'ABC' })), {
    tipo: 'RECEBIDA', idProvedor: 'ABC', telefone: '5566999990000', texto: 'Quero marcar', deMim: false, nome: 'Ana',
  })
  assert.equal((lerEventoEvolution(upsert({ remoteJid: '5566999990000@s.whatsapp.net', fromMe: false, id: 'B' }, { message: { extendedTextMessage: { text: 'oi' } } })) as any).texto, 'oi')
  assert.equal((lerEventoEvolution(upsert({ remoteJid: '5566999990000@s.whatsapp.net', fromMe: false, id: 'C' }, { message: { imageMessage: {} } })) as any).texto, null)
  assert.equal((lerEventoEvolution(upsert({ remoteJid: '5566999990000@s.whatsapp.net', fromMe: true, id: 'D' })) as any).deMim, true)
  // envelopes, legenda, botões e mídia
  const evoMsg = (message: unknown) => lerEventoEvolution(upsert({ remoteJid: '5566999990000@s.whatsapp.net', fromMe: false, id: 'K' }, { message })) as any
  assert.equal(evoMsg({ ephemeralMessage: { message: { extendedTextMessage: { text: 'temporária' } } } }).texto, 'temporária', 'mensagem temporária')
  assert.equal(evoMsg({ viewOnceMessageV2: { message: { imageMessage: { caption: 'olha' } } } }).texto, 'olha', 'visualização única')
  assert.equal(evoMsg({ ephemeralMessage: { message: { documentWithCaptionMessage: { message: { documentMessage: { caption: 'exame' } } } } } }).midia, 'documento')
  assert.equal(evoMsg({ buttonsResponseMessage: { selectedDisplayText: 'Sim' } }).texto, 'Sim')
  assert.equal(evoMsg({ listResponseMessage: { title: 'Terça' } }).texto, 'Terça')
  const foto = evoMsg({ imageMessage: { caption: 'meu exame' } })
  assert.deepEqual([foto.texto, foto.midia, textoParaGravar(foto)], ['meu exame', 'imagem', '[imagem] meu exame'])
  assert.equal(textoParaGravar(evoMsg({ audioMessage: {} })), '[áudio]')
  assert.equal(textoParaGravar(evoMsg({ stickerMessage: {} })), '[figurinha]')
  assert.equal(textoParaGravar(evoMsg({ desconhecida: {} })), '[mensagem sem texto]')
  assert.equal(evoMsg({ conversation: 'oi' }).midia, undefined)
  assert.equal(lerEventoEvolution(upsert({ remoteJid: '5566999990000@s.whatsapp.net', fromMe: false, id: 'L' }, { message: null })).tipo, 'IGNORAR', 'ainda não decifrada')
  assert.equal(evoMsg({ ephemeralMessage: { message: { reactionMessage: { text: '👍' } } } }).tipo, 'IGNORAR', 'reação temporária')
  for (const jid of ['1203630@g.us', 'status@broadcast', '1203@newsletter', '99887766@lid']) {
    assert.equal(lerEventoEvolution(upsert({ remoteJid: jid, fromMe: false, id: 'E' })).tipo, 'IGNORAR', jid)
  }
  assert.equal((lerEventoEvolution(upsert({ remoteJid: '99887766@lid', remoteJidAlt: '5566999990000@s.whatsapp.net', fromMe: false, id: 'F' })) as any).telefone, '5566999990000')
  assert.equal((lerEventoEvolution(upsert({ remoteJid: '99887766@lid', senderPn: '5566999990000@s.whatsapp.net', fromMe: false, id: 'G' })) as any).telefone, '5566999990000')
  assert.equal((lerEventoEvolution(upsert({ remoteJid: '99887766@lid', participantAlt: '5566999990000@s.whatsapp.net', fromMe: false, id: 'I' })) as any).telefone, '5566999990000')
  assert.equal(lerEventoEvolution(upsert({ remoteJid: '1203630@g.us', participantAlt: '5566999990000@s.whatsapp.net', fromMe: false, id: 'J' })).tipo, 'IGNORAR', 'grupo continua fora')
  assert.equal(lerEventoEvolution(upsert({ remoteJid: '1203630@g.us', remoteJidAlt: '5566999990000@s.whatsapp.net', fromMe: false, id: 'H' })).tipo, 'IGNORAR', 'alt só vale para contato em @lid')
  assert.deepEqual(lerEventoEvolution({ event: 'connection.update', data: { state: 'open', wuid: '5566999990000@s.whatsapp.net' } }), { tipo: 'CONECTOU', numero: '5566999990000' })
  assert.equal(lerEventoEvolution({ event: 'connection.update', data: { state: 'close' } }).tipo, 'DESCONECTOU')
  assert.equal(lerEventoEvolution({ event: 'connection.update', data: { state: 'connecting' } }).tipo, 'IGNORAR')
  assert.equal(lerEventoEvolution({ event: 'qrcode.updated', data: {} }).tipo, 'IGNORAR')
  assert.equal(lerEventoEvolution(null).tipo, 'IGNORAR')

  // Foto do contato
  process.env.EVOLUTION_URL = 'https://wa.teste'
  process.env.EVOLUTION_API_KEY = 'global'
  const evo = { id: 'inst', token: 't', provedor: 'EVOLUTION' as const }
  falso(() => json({ wuid: '5566999990000@s.whatsapp.net', profilePictureUrl: 'https://pps/x.jpg' }))
  assert.equal(await buscarFoto(evo, '(66) 99999-0000'), 'https://pps/x.jpg')
  assert.match(chamadas[chamadas.length - 1].url, /\/chat\/fetchProfilePictureUrl\/inst$/)
  assert.deepEqual(JSON.parse(String(chamadas[chamadas.length - 1].init.body)), { number: '5566999990000' })
  falso(() => json({ wuid: '5566999990000@s.whatsapp.net', profilePictureUrl: null }))
  assert.equal(await buscarFoto(evo, '66999990000'), null, 'foto escondida')
  falso(() => json({ link: 'https://z/x.jpg' }))
  assert.equal(await buscarFoto(inst, '66999990000'), 'https://z/x.jpg')
  assert.match(chamadas[chamadas.length - 1].url, /\/profile-picture\?phone=5566999990000$/)
  falso(() => json([{ link: 'https://z/x.jpg' }]))
  assert.equal(await buscarFoto(inst, '66999990000'), 'https://z/x.jpg', 'Z-API em lista')
  const antes = chamadas.length
  assert.equal(await buscarFoto(meta, '66999990000'), null, 'Meta não tem foto')
  assert.equal(chamadas.length, antes, 'Meta nem chama')

  // Evolution mostra "digitando…" pelo tempo pedido antes de enviar
  falso(() => json({ key: { id: 'E1' } }))
  await enviarTexto(evo, '66999990000', 'oi', 3000)
  assert.deepEqual(JSON.parse(String(chamadas[chamadas.length - 1].init.body)), { number: '5566999990000', text: 'oi', delay: 3000 })
  await enviarTexto(evo, '66999990000', 'oi')
  assert.deepEqual(JSON.parse(String(chamadas[chamadas.length - 1].init.body)), { number: '5566999990000', text: 'oi' })

  // Apagar para todos
  falso(() => json({ key: { id: 'M1' }, status: 'PENDING' }))
  await apagarParaTodos(evo, '66999990000', 'M1')
  assert.equal(chamadas[chamadas.length - 1].init.method, 'DELETE')
  assert.match(chamadas[chamadas.length - 1].url, /\/chat\/deleteMessageForEveryone\/inst$/)
  assert.deepEqual(JSON.parse(String(chamadas[chamadas.length - 1].init.body)), { id: 'M1', remoteJid: '5566999990000@s.whatsapp.net', fromMe: true })
  falso(() => json({ value: true }))
  await apagarParaTodos(inst, '66999990000', 'M1')
  assert.equal(chamadas[chamadas.length - 1].init.method, 'DELETE')
  assert.match(chamadas[chamadas.length - 1].url, /\/messages\?messageId=M1&phone=5566999990000&owner=true$/)
  await assert.rejects(apagarParaTodos(meta, '66999990000', 'M1'), ErroProvedor)

  // Eco do "apagar para todos", edição e reação não são mensagem nova
  assert.equal(lerEventoEvolution(upsert({ remoteJid: '5566999990000@s.whatsapp.net', fromMe: true, id: 'R' }, { message: { protocolMessage: { type: 0 } } })).tipo, 'IGNORAR')
  assert.equal(lerEventoEvolution(upsert({ remoteJid: '5566999990000@s.whatsapp.net', fromMe: false, id: 'S' }, { message: { reactionMessage: { text: '👍' } } })).tipo, 'IGNORAR')

  console.log('whatsappProvedor: todos os checks passaram')
}
main()
