import { z } from 'zod'
import { rota } from '@/lib/api'
import { salvarSecao, tipoAgente } from '@/lib/agentesServidor'
import { temRecurso } from '@/lib/planos'
import { ErroPlanoInsuficiente } from '@/lib/tenant'
import { exigirAssistente, MENSAGEM_ULTRA } from '../../acesso'

export async function PATCH(req: Request, { params }: { params: { tipo: string } }) {
  return rota(async () => {
    const { consultorioId, usuarioId, plano } = await exigirAssistente('/ia', true)
    const tipo = tipoAgente.parse(params.tipo)
    if (!temRecurso(plano, tipo === 'RECEPCAO' ? 'iaRecepcao' : 'iaPosVenda')) throw new ErroPlanoInsuficiente(MENSAGEM_ULTRA)
    const { secao, dados } = z.object({ secao: z.string(), dados: z.unknown() }).parse(await req.json())
    return salvarSecao(consultorioId, tipo, secao, dados, usuarioId)
  })
}
