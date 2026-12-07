import { z } from 'zod'

export const DESCRICAO_TOM = {
  AMIGAVEL: 'Use um tom acolhedor e amigável.',
  PROFISSIONAL: 'Use um tom cortês e profissional.',
  DIRETO: 'Responda de forma breve e direta.',
  ENTUSIASMADO: 'Use um tom positivo e animado.',
  CARINHOSO: 'Fale como uma recepcionista meiga, simpática e atenciosa, que quer de verdade ajudar a pessoa a resolver o problema de visão: acolha com cuidado e jeitinho, mostre que entendeu o incômodo dela e conduza com calma, sem pressa e sem melação. Fale de si no feminino ("obrigada", "fico feliz").',
}

export type Tom = keyof typeof DESCRICAO_TOM
export type TipoAgente = 'POS_VENDA' | 'RECUPERACAO' | 'RECEPCAO'
type Tipo = TipoAgente

const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const blocoHorario = z.object({
  dias: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  de: hora,
  ate: hora,
}).refine(({ de, ate }) => de < ate, 'O horário de fim precisa ser posterior ao início.')

export type BlocoHorario = z.infer<typeof blocoHorario>
export const HORARIO_PADRAO: BlocoHorario[] = [{ dias: [1, 2, 3, 4, 5], de: '08:00', ate: '18:00' }]

const campos = {
  nome: z.string().trim().min(2).max(30),
  tom: z.enum(['AMIGAVEL', 'PROFISSIONAL', 'DIRETO', 'ENTUSIASMADO', 'CARINHOSO']),
  gatilhos: z.array(z.string().trim().min(2).max(40)).max(20),
  desinteresseNaoContatar: z.boolean(),
  horario: z.array(blocoHorario).min(1).max(4),
  cadenciaDias: z.array(z.number().int().min(1).max(15)).max(3),
  seNaoResponderEquipe: z.boolean(),
  notificarUsuarioId: z.string().min(1).nullable(),
  ativo: z.boolean(),
}
/**
 * Só a recepção usa (coluna `extras`). Valores padrão copiados da operação
 * que já roda isso em ótica: 6 follow-ups em 3 dias, agenda em blocos de 30 min,
 * 1 h de antecedência, 60 dias de janela e até 8 marcações da IA por dia.
 */
const minutos = (max: number) => z.number().int().min(10).max(max)
export const recepcaoSchema = z.object({
  perguntas: z.array(z.string().trim().min(3).max(160)).max(5),
  palavrasEntrada: z.array(z.string().trim().min(2).max(60)).max(20),
  modoOferta: z.enum(['DIRETO', 'CONCORRIDA']),
  profissionalId: z.string().min(1).nullable(),
  antecedenciaMin: z.number().int().min(0).max(2880),
  janelaDias: z.number().int().min(1).max(60),
  maxPorDia: z.number().int().min(1).max(50),
  followupMin: z.array(minutos(4320)).max(6),
  lembretesMin: z.array(minutos(2880)).max(3),
  /** Valor da consulta que a IA pode informar; vazio = preço vai para a equipe. */
  valorConsulta: z.number().int().min(1).max(100_000).nullable(),
})
export type ConfigRecepcao = z.infer<typeof recepcaoSchema>

export const RECEPCAO_PADRAO: ConfigRecepcao = {
  perguntas: [
    'Qual o motivo da consulta: dificuldade para enxergar, dor de cabeça, vista cansada ou revisão de rotina?',
    'Prefere ser atendido de manhã ou à tarde?',
  ],
  palavrasEntrada: [],
  modoOferta: 'DIRETO',
  profissionalId: null,
  antecedenciaMin: 60,
  janelaDias: 60,
  maxPorDia: 8,
  followupMin: [20, 60, 120, 180, 1440, 2880],
  lembretesMin: [1440, 60],
  valorConsulta: null,
}

const configuracao = z.object({ ...campos, recepcao: recepcaoSchema })

export type ConfigAgente = z.infer<typeof configuracao> & { tipo: Tipo }

export const SECOES = {
  identidade: configuracao.pick({ nome: true, tom: true }),
  gatilhos: configuracao.pick({ gatilhos: true }),
  desinteresse: configuracao.pick({ desinteresseNaoContatar: true }),
  horario: configuracao.pick({ horario: true }),
  cadencia: configuracao.pick({ cadenciaDias: true }),
  seNaoResponder: configuracao.pick({ seNaoResponderEquipe: true }),
  notificacao: configuracao.pick({ notificarUsuarioId: true }),
  perguntas: z.object({ recepcao: recepcaoSchema.pick({ perguntas: true }) }),
  entrada: z.object({ recepcao: recepcaoSchema.pick({ palavrasEntrada: true }) }),
  agendamento: z.object({ recepcao: recepcaoSchema.pick({ modoOferta: true, profissionalId: true, antecedenciaMin: true, janelaDias: true, maxPorDia: true, valorConsulta: true }) }),
  followup: z.object({ recepcao: recepcaoSchema.pick({ followupMin: true }) }),
  lembretes: z.object({ recepcao: recepcaoSchema.pick({ lembretesMin: true }) }),
}
export type NomeSecao = keyof typeof SECOES

/** Seções que cada agente mostra: a recepção troca a cadência em dias pelo follow-up em minutos. */
export function secoesDo(tipo: Tipo): NomeSecao[] {
  return tipo === 'RECEPCAO'
    ? ['identidade', 'perguntas', 'gatilhos', 'desinteresse', 'entrada', 'agendamento', 'horario', 'followup', 'lembretes', 'seNaoResponder', 'notificacao']
    : ['identidade', 'gatilhos', 'desinteresse', 'horario', 'cadencia', 'seNaoResponder', 'notificacao']
}

export function PADRAO_AGENTE(tipo: Tipo): ConfigAgente {
  const recepcao = tipo === 'RECEPCAO'
  return {
    tipo,
    nome: tipo === 'POS_VENDA' ? 'Assistente de pós-venda' : recepcao ? 'Assistente de recepção' : 'Assistente de recuperação',
    tom: recepcao ? 'ENTUSIASMADO' : 'AMIGAVEL',
    gatilhos: recepcao
      ? ['falar com humano', 'atendente', 'urgente', 'reclamação', 'problema', 'cancelar', 'reagendar', 'não posso ir']
      : ['falar com atendente', 'humano', 'reclamação'],
    desinteresseNaoContatar: false,
    horario: [{ ...HORARIO_PADRAO[0], dias: [...HORARIO_PADRAO[0].dias] }],
    cadenciaDias: recepcao ? [] : [3],
    seNaoResponderEquipe: recepcao,
    notificarUsuarioId: null,
    // A recepção responde a qualquer número novo: nasce desligada, a clínica liga quando quiser.
    ativo: !recepcao,
    recepcao: { ...RECEPCAO_PADRAO, perguntas: [...RECEPCAO_PADRAO.perguntas], palavrasEntrada: [],
      followupMin: [...RECEPCAO_PADRAO.followupMin], lembretesMin: [...RECEPCAO_PADRAO.lembretesMin] },
  }
}

export function configDoAgente(linha: unknown, tipo: Tipo): ConfigAgente {
  const config = PADRAO_AGENTE(tipo)
  const dados = z.record(z.unknown()).safeParse(linha)
  if (!dados.success) return config

  for (const campo of Object.keys(campos) as (keyof typeof campos)[]) {
    const valor = campos[campo].safeParse(dados.data[campo])
    if (valor.success) Object.assign(config, { [campo]: valor.data })
  }
  const extras = z.record(z.unknown()).safeParse(dados.data.extras)
  if (extras.success) {
    for (const campo of Object.keys(recepcaoSchema.shape) as (keyof ConfigRecepcao)[]) {
      const valor = recepcaoSchema.shape[campo].safeParse(extras.data[campo])
      if (valor.success) Object.assign(config.recepcao, { [campo]: valor.data })
    }
  }
  return config
}

export function completude(config: ConfigAgente): number {
  const secoes = secoesDo(config.tipo).map((nome) => SECOES[nome])
  return Math.round(100 * secoes.filter((secao) => secao.safeParse(config).success).length / secoes.length)
}

export function normalizar(texto: string): string {
  return texto.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ')
}

export function bateGatilho(texto: string, gatilhos: string[]): string | null {
  const normalizado = normalizar(texto)
  return gatilhos.find((gatilho) => {
    const literal = normalizar(gatilho).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return literal && new RegExp(`(^|[^\\p{L}\\p{N}])${literal}(?=$|[^\\p{L}\\p{N}])`, 'u').test(normalizado)
  }) ?? null
}
