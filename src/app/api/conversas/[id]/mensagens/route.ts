import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { exigirAssistente } from '@/app/api/ia/acesso'
import { rota, ErroDeNegocio } from '@/lib/api'
import { registrarAuditoria } from '@/lib/auditoria'
import { enviarNaConversa, equipeRespondeu } from '@/lib/conversasServidor'
import { primeiroNome } from '@/lib/ia'
import { prisma } from '@/lib/prisma'

export function POST(req: NextRequest, { params }: { params: { id: string } }) {
  return rota(async () => {
    const { consultorioId, usuarioId } = await exigirAssistente('/conversas', true)
    const { texto } = z.object({ texto: z.string().trim().min(1).max(1000) }).parse(await req.json())
    const [c, eu] = await Promise.all([
      prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId }, select: { whatsappIdentificarAtendente: true } }),
      prisma.usuario.findFirst({ where: { id: usuarioId, consultorioId }, select: { nome: true } }),
    ])
    const pode = await prisma.conversaIA.count({
      where: { id: params.id, consultorioId, status: { in: ['ABERTA', 'COM_EQUIPE'] },
        paciente: { consultorioId, aceitaContato: true, ativo: true }, consultorio: { whatsappStatus: 'CONECTADO' } },
    })
    if (!pode) throw new ErroDeNegocio('Confira a conexão do WhatsApp e se a conversa ainda pode receber mensagens.')
    await equipeRespondeu(consultorioId, { id: params.id })
    const nome = c.whatsappIdentificarAtendente && eu?.nome ? primeiroNome(eu.nome) : null
    await enviarNaConversa(consultorioId, params.id, nome ? `*${nome}:* ${texto}` : texto, 'EQUIPE', usuarioId)
    registrarAuditoria({ consultorioId, usuarioId, entidade: 'ConversaIA', entidadeId: params.id, acao: 'RESPOSTA_EQUIPE' })
    return { ok: true }
  })
}
