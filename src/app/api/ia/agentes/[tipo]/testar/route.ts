import { z } from 'zod'
import { rota } from '@/lib/api'
import { SECOES } from '@/lib/agentesIA'
import { carregarAgente, reservarTesteAgente, textoDaBase, tipoAgente } from '@/lib/agentesServidor'
import { testarAgente } from '@/lib/iaConversa'
import { prisma } from '@/lib/prisma'
import { temRecurso } from '@/lib/planos'
import { testarRecepcao } from '@/lib/recepcao'
import { ErroPlanoInsuficiente } from '@/lib/tenant'
import { exigirAssistente, MENSAGEM_ULTRA } from '../../../acesso'
import { bateGatilho } from '@/lib/agentesIA'

const corpo = z.object({
  turnos: z.array(z.object({
    autor: z.enum(['PACIENTE', 'IA', 'EQUIPE']),
    texto: z.string().trim().min(1).max(500),
  })).min(1).max(12).refine((turnos) => turnos.at(-1)?.autor === 'PACIENTE', 'O último turno precisa ser do paciente.'),
  config: SECOES.identidade.merge(SECOES.gatilhos).partial().optional(),
})

export async function POST(req: Request, { params }: { params: { tipo: string } }) {
  return rota(async () => {
    const { consultorioId, plano } = await exigirAssistente('/ia', true)
    const tipo = tipoAgente.parse(params.tipo)
    if (!temRecurso(plano, tipo === 'RECEPCAO' ? 'iaRecepcao' : 'iaPosVenda')) throw new ErroPlanoInsuficiente(MENSAGEM_ULTRA)
    const { turnos, config } = corpo.parse(await req.json())
    await reservarTesteAgente(consultorioId)
    const [salva, conhecimento, clinica] = await Promise.all([
      carregarAgente(consultorioId, tipo),
      textoDaBase(consultorioId),
      prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId }, select: { nome: true } }),
    ])
    if (tipo === 'RECEPCAO') {
      const agente = { ...salva, ...config }
      const gatilho = bateGatilho(turnos.at(-1)!.texto, agente.gatilhos)
      if (gatilho) return { classificacao: 'EQUIPE', resposta: null, gatilho }
      const r = await testarRecepcao(consultorioId, agente, turnos)
      return { classificacao: r.acao, resposta: r.resposta, gatilho: null, horario: r.horario || null }
    }
    return testarAgente({ clinica: clinica.nome, config: { ...salva, ...config }, conhecimento, turnos })
  })
}
