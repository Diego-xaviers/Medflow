/**
 * Check das regras do WhatsApp. Rode com `npm run check:whatsapp`.
 * `assert` puro, sem framework: mesma razão de `lotesIA.check.ts`.
 */

import assert from 'node:assert/strict'
import {
  prazoDaConfiguracao,
  textoDoPrazo,
  textoDoRestante,
  acaoDaResposta,
  cotaDoDia,
  dentroDaJanela,
  horarioDoLote,
  pediuParar,
  iaAtendeLead,
  fotoVencida,
  fotoEmAposFalha,
digitandoMs,
partesDaResposta,
  podeApagar,
  ORIGEM_LEAD,
  doTelefone,
  ehEcoNosso,
  statusAposSalvar,
  entraNoPosVenda,
  enviosDaRodada,
  espacar,
  lembreteDaRecuperacao,
  numeroLegivel,
  posVendaVencido,
  janelaDeEnvio,
  mesmoTelefone,
  proximoPasso,
  tituloDaEquipe,
  textoDaAutorizacao,
  type ItemFila,
  aindaNaFila,
} from './whatsappRegras'

const fimDeSemana = [{ dias: [6], de: '09:00', ate: '14:00' }]
assert.deepEqual(horarioDoLote(fimDeSemana, null), [])
assert.deepEqual(horarioDoLote(fimDeSemana, [{ dias: [5, 6], de: '10:00', ate: '19:00' }]),
  [{ dias: [6], de: '10:00', ate: '14:00' }])
assert.deepEqual(horarioDoLote(fimDeSemana, { invalido: true }), [])
assert.ok(pediuParar('Humano, pare de me mandar mensagens!'))
assert.ok(!pediuParar('Quero falar com um humano.'))

const fuso = 'America/Sao_Paulo'
const agora = new Date('2026-11-19T15:00:00Z')
const hoje = agora
const futuro = new Date(agora.getTime() + 3600_000)
const passado = new Date(agora.getTime() - 3600_000)
const menos = (n: number, _un: 'h') => new Date(agora.getTime() - n * 3600_000)
const diasAtras = (n: number) => new Date(hoje.getTime() - n * 86400_000)
const item = (tipo: ItemFila['tipo']) => (id: string, enviarEm = passado): ItemFila => ({ id, tipo, enviarEm })
const pos = item('POS_VENDA')
const lem = item('LEMBRETE')
const rec = item('RECUPERACAO')
const consulta = (over: Partial<Parameters<typeof entraNoPosVenda>[0]> = {}) => ({
  status: 'CONCLUIDA',
  dataHora: diasAtras(7),
  temReceita: true,
  pacienteAtivo: true,
  aceitaContato: true,
  telefone: '11999998888',
  temConversaAberta: false,
  ...over,
})

assert.equal(dentroDaJanela(new Date('2026-11-23T11:00:00Z'), fuso), true) // seg 8h SP
assert.equal(dentroDaJanela(new Date('2026-11-23T10:59:00Z'), fuso), false) // seg 7h59
assert.equal(dentroDaJanela(new Date('2026-11-23T21:00:00Z'), fuso), false) // seg 18h
assert.equal(dentroDaJanela(new Date('2026-11-21T14:00:00Z'), fuso), false) // sáb
// Cuiabá é UTC-4: 11h30Z ainda é 7h30 lá (em SP já seria 8h30)
assert.equal(dentroDaJanela(new Date('2026-11-23T11:30:00Z'), 'America/Cuiaba'), false)
assert.equal(dentroDaJanela(new Date('2026-11-23T12:00:00Z'), 'America/Cuiaba'), true)
// seg 02h UTC = domingo 23h em SP
assert.equal(dentroDaJanela(new Date('2026-11-23T02:00:00Z'), fuso), false)

// janela de envio do dia (liberarHoje): fora dela cai no próximo dia útil
const janela = (iso: string) => {
  const j = janelaDeEnvio(new Date(iso), fuso)
  return [j.de.toISOString(), j.ate.toISOString()]
}
assert.deepEqual(janela('2026-11-23T13:00:00.000Z'), ['2026-11-23T13:00:00.000Z', '2026-11-23T21:00:00.000Z']) // seg 10h
assert.deepEqual(janela('2026-11-23T22:00:00.000Z'), ['2026-11-24T11:00:00.000Z', '2026-11-24T21:00:00.000Z']) // seg 19h → ter
assert.deepEqual(janela('2026-11-27T22:00:00.000Z'), ['2026-11-30T11:00:00.000Z', '2026-11-30T21:00:00.000Z']) // sex 19h → seg
assert.deepEqual(janela('2026-11-23T09:00:00.000Z'), ['2026-11-23T11:00:00.000Z', '2026-11-23T21:00:00.000Z']) // seg 6h → 8h
assert.deepEqual(janela('2026-11-21T14:00:00.000Z'), ['2026-11-23T11:00:00.000Z', '2026-11-23T21:00:00.000Z']) // sáb → seg

const h = espacar(20, new Date('2026-11-23T11:00:00Z'), new Date('2026-11-23T21:00:00Z'), () => 0.5)
assert.equal(h.length, 20)
assert.ok(h.every((x, i) => i === 0 || x > h[i - 1]))
assert.ok(h[0] >= new Date('2026-11-23T11:00:00Z') && h[19] < new Date('2026-11-23T21:00:00Z'))
assert.deepEqual(espacar(0, new Date(), new Date()), [])
// extremos do sorteio continuam crescentes e dentro do intervalo
for (const r of [0, 0.999999]) {
  const e = espacar(20, new Date('2026-11-23T11:00:00Z'), new Date('2026-11-23T21:00:00Z'), () => r)
  assert.ok(e.every((x, i) => i === 0 || x > e[i - 1]))
  assert.ok(e[19] < new Date('2026-11-23T21:00:00Z'))
}

// cota: limite 20, já enviados 18 → 2, pós-venda primeiro
assert.deepEqual(cotaDoDia([rec('r1'), pos('p1'), lem('l1')], 18, 20, agora), ['p1', 'l1'])
assert.deepEqual(cotaDoDia([rec('r1', futuro)], 0, 20, agora), []) // ainda não venceu
assert.deepEqual(cotaDoDia([pos('p1')], 20, 20, agora), []) // limite batido
assert.deepEqual(cotaDoDia([pos('p1')], 25, 20, agora), []) // acima do limite

// próximo passo
assert.equal(proximoPasso({ status: 'ABERTA', aberturaEnviadaEm: menos(71, 'h'), lembreteEnviadoEm: null, ultimaRespostaEm: null }, agora), 'NADA')
assert.equal(proximoPasso({ status: 'ABERTA', aberturaEnviadaEm: menos(72, 'h'), lembreteEnviadoEm: null, ultimaRespostaEm: null }, agora), 'LEMBRETE')
assert.equal(proximoPasso({ status: 'ABERTA', aberturaEnviadaEm: menos(150, 'h'), lembreteEnviadoEm: menos(72, 'h'), ultimaRespostaEm: null }, agora), 'ENCERRAR')
assert.equal(proximoPasso({ status: 'ABERTA', aberturaEnviadaEm: menos(100, 'h'), lembreteEnviadoEm: null, ultimaRespostaEm: menos(1, 'h') }, agora), 'NADA')
assert.equal(proximoPasso({ status: 'COM_EQUIPE', aberturaEnviadaEm: menos(100, 'h'), lembreteEnviadoEm: null, ultimaRespostaEm: null }, agora), 'NADA')

// pós-venda
assert.equal(entraNoPosVenda(consulta({ dataHora: diasAtras(7) }), hoje, fuso), true)
assert.equal(entraNoPosVenda(consulta({ dataHora: diasAtras(6) }), hoje, fuso), false)
assert.equal(entraNoPosVenda(consulta({ dataHora: diasAtras(14) }), hoje, fuso), true)
assert.equal(entraNoPosVenda(consulta({ dataHora: diasAtras(15) }), hoje, fuso), false)
assert.equal(entraNoPosVenda(consulta({ temReceita: false }), hoje, fuso), false)
assert.equal(entraNoPosVenda(consulta({ status: 'FALTOU' }), hoje, fuso), false)
assert.equal(entraNoPosVenda(consulta({ telefone: '  ' }), hoje, fuso), false)
assert.equal(entraNoPosVenda(consulta({ temConversaAberta: true }), hoje, fuso), false)
// dia da clínica: 02h UTC de 13/11 ainda é dia 12 em SP → 7 dias antes de 19/11
assert.equal(entraNoPosVenda(consulta({ dataHora: new Date('2026-11-13T02:00:00Z') }), new Date('2026-11-19T15:00:00Z'), fuso), true)
// 01h UTC de 19/11 ainda é dia 18 em SP → 6 dias
assert.equal(entraNoPosVenda(consulta({ dataHora: new Date('2026-11-13T02:00:00Z') }), new Date('2026-11-19T01:00:00Z'), fuso), false)

// mesmoTelefone: nono dígito do WhatsApp
assert.equal(mesmoTelefone('5511999998888', '5511999998888'), true)
assert.equal(mesmoTelefone('551199998888', '5511999998888'), true)
assert.equal(mesmoTelefone('5511999998888', '551199998888'), true)
assert.equal(mesmoTelefone('5511999998888', '5521999998888'), false) // outro DDD
assert.equal(mesmoTelefone('551132228888', '5511932228888'), false) // fixo não ganha 9
assert.equal(mesmoTelefone(null, '5511999998888'), false)
assert.equal(mesmoTelefone(null, null), false)

// doTelefone: cadastro em qualquer formato, evento do provedor sem o nono dígito
const pacs = [
  { id: 'mae', telefone: '(11) 99999-8888' },
  { id: 'filho', telefone: '11 99999 8888' },
  { id: 'outro', telefone: '(11) 97777-6666' },
  { id: 'sem', telefone: null },
]
const tel = (p: { telefone: string | null }) => p.telefone
assert.deepEqual(doTelefone(pacs, tel, '551199998888').map((p) => p.id), ['mae', 'filho']) // compartilhado
assert.deepEqual(doTelefone(pacs, tel, '5511977776666').map((p) => p.id), ['outro'])
assert.deepEqual(doTelefone(pacs, tel, '5511900001111'), [])
assert.deepEqual(doTelefone(pacs, tel, ''), [])

// ehEcoNosso
const nossa = [{ texto: 'Oi, Maria!', criadoEm: new Date(agora.getTime() - 4 * 60_000) }]
assert.equal(ehEcoNosso('Oi, Maria!', nossa, agora), true)
assert.equal(ehEcoNosso('Oi, Maria!', [{ texto: 'Oi, Maria!', criadoEm: new Date(agora.getTime() - 6 * 60_000) }], agora), false)
assert.equal(ehEcoNosso('Outro texto', nossa, agora), false)
assert.equal(ehEcoNosso(null, nossa, agora), false)
assert.equal(ehEcoNosso('Oi, Maria!', [], agora), false)

// acaoDaResposta
assert.deepEqual(acaoDaResposta('TUDO_BEM'), { fim: 'RESOLVIDA', recusou: false })
assert.deepEqual(acaoDaResposta('NAO_QUER'), { fim: 'RESOLVIDA', recusou: true })
assert.deepEqual(acaoDaResposta('PARAR'), { fim: 'PARAR' })
assert.deepEqual(acaoDaResposta('QUER_MARCAR'), { fim: 'EQUIPE', motivo: 'Quer marcar', prioridade: 'normal' })
assert.deepEqual(acaoDaResposta('QUEIXA'), { fim: 'EQUIPE', motivo: 'Relatou desconforto com o grau', prioridade: 'alta' })
assert.deepEqual(acaoDaResposta('OUTRO'), { fim: 'EQUIPE', motivo: 'Precisa da equipe', prioridade: 'normal' })
assert.equal(tituloDaEquipe('Maria', 'Quer marcar'), 'Maria quer marcar')
assert.equal(tituloDaEquipe('João', 'Relatou desconforto com o grau'), 'João relatou desconforto com o grau')

assert.equal(statusAposSalvar('SEM_INSTANCIA'), 'DESCONECTADO')
assert.equal(statusAposSalvar('EM_CONFIGURACAO'), 'DESCONECTADO')
assert.equal(statusAposSalvar('CONECTADO'), 'CONECTADO')
assert.equal(statusAposSalvar('DESCONECTADO'), 'DESCONECTADO')

// textoDaAutorizacao
const auth = (over: Partial<Parameters<typeof textoDaAutorizacao>[0]> = {}) =>
  textoDaAutorizacao({
    titulo: 'Sem exame há 6 a 12 meses',
    total: 48,
    ritmo: 20,
    inicio: new Date('2026-11-23T03:00:00Z'), // seg 23/11 00:00 em São Paulo
    numero: '5511987654321',
    fuso,
    ...over,
  })
assert.equal(
  auth(),
  'Lote: Sem exame há 6 a 12 meses · 48 pacientes. A IA vai enviar 20 mensagens por dia, de 8h às 18h, espaçadas ao longo do dia, de 23/11 a 25/11, pelo WhatsApp (11) 98765-4321. Você autoriza o envio de mensagens para este lote?',
)
assert.ok(auth({ inicio: new Date('2026-11-27T03:00:00Z') }).includes('de 27/11 a 01/12'))
assert.ok(auth({ inicio: new Date('2026-11-28T03:00:00Z') }).includes('de 30/11 a 02/12')) // sábado: começa segunda
assert.ok(!auth({ numero: null }).includes('pelo WhatsApp'))
assert.ok(auth({ numero: null }).includes('a 25/11. Você autoriza'))
assert.ok(auth({ numero: '12345' }).includes('pelo WhatsApp 12345'))
assert.ok(auth({ total: 1 }).includes('1 paciente.'))

// enviosDaRodada (seg 23/11, São Paulo = UTC-3)
assert.equal(enviosDaRodada(20, new Date('2026-11-23T11:00:00Z'), fuso), 2) // 8h: 10 rodadas
assert.equal(enviosDaRodada(20, new Date('2026-11-23T20:30:00Z'), fuso), 20) // 17h30: última
assert.equal(enviosDaRodada(0, new Date('2026-11-23T11:00:00Z'), fuso), 0)
assert.equal(enviosDaRodada(-3, new Date('2026-11-23T11:00:00Z'), fuso), 0)
assert.equal(enviosDaRodada(5, new Date('2026-11-23T16:00:00Z'), fuso), 1) // 13h: 5 rodadas

// lembreteDaRecuperacao
assert.equal(lembreteDaRecuperacao('APROVADO'), 'LEMBRAR')
assert.equal(lembreteDaRecuperacao('CONCLUIDO'), 'LEMBRAR')
assert.equal(lembreteDaRecuperacao('PAUSADO'), 'SEGURAR')
assert.equal(lembreteDaRecuperacao('DESCARTADO'), 'ENCERRAR')
assert.equal(lembreteDaRecuperacao(null), 'ENCERRAR')

// posVendaVencido
assert.equal(posVendaVencido(diasAtras(14), hoje, fuso), false)
assert.equal(posVendaVencido(diasAtras(15), hoje, fuso), true)
assert.equal(posVendaVencido(diasAtras(7), hoje, fuso), false)

assert.equal(numeroLegivel('5511987654321'), '(11) 98765-4321')

// aindaNaFila
assert.equal(aindaNaFila('LIBERADO', null), true)
assert.equal(aindaNaFila('LIBERADO', 'AGUARDANDO_ENVIO'), true)
assert.equal(aindaNaFila('LIBERADO', 'ENCERRADA'), false)
assert.equal(aindaNaFila('AGUARDANDO', null), false)

// prazo de 24 h da instância
{
  const desde = new Date('2026-11-23T12:00:00Z')
  const p = prazoDaConfiguracao(desde, new Date('2026-11-23T18:40:00Z'))!
  assert.equal(p.prazo.toISOString(), '2026-11-24T12:00:00.000Z')
  assert.equal(p.atrasado, false)
  assert.equal(textoDoRestante(p.restanteMs), 'faltam 17h 20min')
  const atrasado = prazoDaConfiguracao(desde.toISOString(), new Date('2026-11-24T13:05:00Z'))!
  assert.equal(atrasado.atrasado, true)
  assert.equal(textoDoRestante(atrasado.restanteMs), 'atrasado 1h 05min')
  assert.equal(textoDoRestante(30 * 60_000), 'faltam 30min')
  assert.equal(prazoDaConfiguracao(null), null)
  assert.equal(prazoDaConfiguracao('lixo'), null)
  assert.equal(textoDoPrazo(p.prazo, 'America/Sao_Paulo'), '24/11 às 09:00')
  assert.equal(textoDoPrazo(p.prazo, 'America/Cuiaba'), '24/11 às 08:00')
}

// IA de recepção: quem ela atende entre os números que escreveram sem conversa aberta
{
  const p = (o: Partial<{ ativo: boolean; aceitaContato: boolean; origemContato: string | null }> = {}) =>
    ({ ativo: true, aceitaContato: true, origemContato: 'Indicação', ...o })
  const lead = (texto: string | null, pacientes: ReturnType<typeof p>[], palavras: string[] = [], reabrirLead = false) =>
    iaAtendeLead({ texto, palavras, reabrirLead, pacientes })
  assert.equal(lead('oi', []), true, 'número novo, sem palavras: lead')
  assert.equal(lead('oi', [p()]), false, 'paciente cadastrado fica com a equipe')
  assert.equal(lead('vi o anúncio', [], ['anuncio']), true, 'palavra de entrada sem acento')
  assert.equal(lead('oi', [], ['anuncio']), false, 'sem a palavra fica com a equipe')
  assert.equal(lead('anuncio', [p({ aceitaContato: false })], ['anuncio']), false, 'quem pediu para parar nunca vai para a IA')
  assert.equal(lead('anuncio', [p({ ativo: false })], ['anuncio']), false, 'só paciente inativo: equipe')
  assert.equal(lead('oi', [p({ origemContato: ORIGEM_LEAD })], [], true), true, 'lead da recepção que voltou')
  assert.equal(lead('oi', [p({ origemContato: ORIGEM_LEAD })], [], false), false, 'sem reabrir lead, cadastrado é da equipe')
  assert.equal(lead('oi', [p({ origemContato: 'WhatsApp' })], [], true), false, 'contato que só a equipe atendeu não vira lead')
  assert.equal(lead(null, []), true, 'áudio ou imagem de número novo')
}

// Foto do contato renovada a cada 24 h
{
  const agora = new Date('2026-12-07T12:00:00Z')
  const horasAtras = (h: number) => new Date(agora.getTime() - h * 3600_000)
  assert.equal(fotoVencida(null, agora), true, 'nunca buscada')
  assert.equal(fotoVencida(horasAtras(23), agora), false)
  assert.equal(fotoVencida(horasAtras(25), agora), true)
  const falhou = fotoEmAposFalha(agora)
  assert.equal(fotoVencida(falhou, new Date(agora.getTime() + 59 * 60_000)), false, 'falha espera 1 h')
  assert.equal(fotoVencida(falhou, new Date(agora.getTime() + 61 * 60_000)), true, 'e tenta de novo')
}

// Apagar para todos: só mensagem da clínica, enviada, até 48 h
{
  const agora = new Date('2026-12-07T12:00:00Z')
  const m = (o: Partial<Parameters<typeof podeApagar>[0]> = {}) =>
    ({ autor: 'EQUIPE' as const, criadoEm: new Date(agora.getTime() - 3600_000), idProvedor: 'M1', apagadaEm: null, ...o })
  const horas = (h: number) => new Date(agora.getTime() - h * 3600_000)
  assert.equal(podeApagar(m(), agora), true)
  assert.equal(podeApagar(m({ autor: 'IA', criadoEm: horas(47) }), agora), true)
  assert.equal(podeApagar(m({ criadoEm: horas(49) }), agora), false, 'passou de 2 dias')
  assert.equal(podeApagar(m({ autor: 'PACIENTE' }), agora), false, 'mensagem do paciente')
  assert.equal(podeApagar(m({ idProvedor: null }), agora), false, 'não saiu pelo WhatsApp')
  assert.equal(podeApagar(m({ apagadaEm: horas(1) }), agora), false, 'já apagada')
}

// Resposta da IA com cara de gente: "digitando…" proporcional ao texto e até 2 balões
{
  assert.equal(digitandoMs('ok'), 2500, 'mínimo')
  assert.equal(digitandoMs('x'.repeat(100)), 5000)
  assert.equal(digitandoMs('x'.repeat(400)), 8000, 'teto: o webhook não pode esperar demais')
  assert.deepEqual(partesDaResposta('Oi, tudo bem?'), ['Oi, tudo bem?'])
  assert.deepEqual(partesDaResposta('Oi! Aqui é a Júlia 😊\n\nO que te fez procurar o exame?'), ['Oi! Aqui é a Júlia 😊', 'O que te fez procurar o exame?'])
  assert.deepEqual(partesDaResposta('a\n\n\nb\n\nc'), ['a', 'b\n\nc'], 'no máximo 2 balões')
  assert.deepEqual(partesDaResposta('linha 1\nlinha 2'), ['linha 1\nlinha 2'], 'quebra simples fica no mesmo balão')
  assert.deepEqual(partesDaResposta('  \n\n  oi  '), ['oi'])
}

console.log('whatsapp: todos os checks passaram')
