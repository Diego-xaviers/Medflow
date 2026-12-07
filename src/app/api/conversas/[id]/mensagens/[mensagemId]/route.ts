import type { NextRequest } from 'next/server'
import { exigirAssistente } from '@/app/api/ia/acesso'
import { rota, ErroDeNegocio } from '@/lib/api'
import { instanciaDo } from '@/lib/conversasServidor'
import { prisma } from '@/lib/prisma'
import { apagarParaTodos } from '@/lib/whatsappProvedor'
import { podeApagar, TEXTO_APAGADA } from '@/lib/whatsappRegras'

type Params = { params: { id: string; mensagemId: string } }

/** Apaga para todos uma mensagem que a clínica enviou; o texto original fica só na auditoria. */
export function DELETE(_req: NextRequest, { params }: Params) {
  return rota(async () => {
    const { consultorioId, usuarioId } = await exigirAssistente('/conversas', true)
    const m = await prisma.mensagemIA.findFirst({
      where: { id: params.mensagemId, conversaId: params.id, consultorioId },
      select: { autor: true, texto: true, criadoEm: true, idProvedor: true, apagadaEm: true, conversa: { select: { paciente: { select: { telefone: true } } } } },
    })
    if (!m) throw new ErroDeNegocio('Mensagem não encontrada.', 404)
    const agora = new Date()
    if (!podeApagar(m, agora)) throw new ErroDeNegocio('Só dá para apagar mensagem enviada pela clínica até 2 dias depois.')
    const instancia = await instanciaDo(consultorioId)
    const telefone = m.conversa.paciente.telefone
    if (!instancia || !telefone) throw new ErroDeNegocio('Conecte o WhatsApp para apagar a mensagem.')

    // Marca antes de chamar o provedor: dois cliques não apagam duas vezes.
    const onde = { id: params.mensagemId, consultorioId }
    const { count } = await prisma.mensagemIA.updateMany({ where: { ...onde, apagadaEm: null }, data: { apagadaEm: agora, apagadaPorId: usuarioId } })
    if (!count) return { ok: true }
    try {
      await apagarParaTodos(instancia, telefone, m.idProvedor!)
    } catch (erro) {
      await prisma.mensagemIA.updateMany({ where: onde, data: { apagadaEm: null, apagadaPorId: null } })
      throw erro
    }
    // O texto só some junto com a cópia na auditoria.
    await prisma.$transaction([
      prisma.logAuditoria.create({ data: { consultorioId, usuarioId, acao: 'MENSAGEM_APAGADA', entidade: 'MensagemIA', entidadeId: params.mensagemId, detalhes: m.texto } }),
      prisma.mensagemIA.updateMany({ where: onde, data: { texto: TEXTO_APAGADA } }),
    ])
    return { ok: true }
  })
}
