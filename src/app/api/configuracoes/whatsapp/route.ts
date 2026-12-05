import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { exigirAssistente } from '@/app/api/ia/acesso'
import { rota, ErroDeNegocio } from '@/lib/api'
import { registrarAuditoria } from '@/lib/auditoria'
import { instanciaDo } from '@/lib/conversasServidor'
import { prisma } from '@/lib/prisma'
import { enviarTexto, telefoneE164 } from '@/lib/whatsappProvedor'

const CAMPOS = {
  whatsappIdentificarAtendente: true, iaPausaTemporaria: true, recepcaoReabrirLead: true,
  whatsappModoTeste: true, whatsappNumerosTeste: true, whatsappNumerosAviso: true,
} as const

/** Número como a tela mostra e o WhatsApp entende; inválido vira erro de formulário. */
const numeros = z.array(z.string().max(30)).max(10).transform((lista, ctx) => {
  const limpos = lista.map((n) => telefoneE164(n))
  if (limpos.some((n) => !n)) ctx.addIssue({ code: 'custom', message: 'Confira os números: use DDD e número.' })
  return [...new Set(limpos.filter((n): n is string => !!n))]
})

const ajuste = z.object({
  whatsappIdentificarAtendente: z.boolean(),
  iaPausaTemporaria: z.boolean(),
  recepcaoReabrirLead: z.boolean(),
  whatsappModoTeste: z.boolean(),
  whatsappNumerosTeste: numeros,
  whatsappNumerosAviso: numeros,
}).partial()

export function GET() {
  return rota(async () => {
    const { consultorioId, papel } = await exigirAssistente('/ia', true)
    const c = await prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId }, select: CAMPOS })
    return { ...c, podeEditar: papel === 'DONO' }
  })
}

export function PATCH(req: NextRequest) {
  return rota(async () => {
    const { consultorioId, usuarioId, papel } = await exigirAssistente('/ia', true)
    if (papel !== 'DONO') throw new ErroDeNegocio('Só o dono do consultório altera estas configurações.', 403)
    const dados = ajuste.parse(await req.json())
    if (dados.whatsappModoTeste && !dados.whatsappNumerosTeste?.length) {
      const atual = await prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId }, select: { whatsappNumerosTeste: true } })
      if (!atual.whatsappNumerosTeste.length) throw new ErroDeNegocio('Cadastre ao menos um número de teste antes de ligar o modo teste.')
    }
    const c = await prisma.consultorio.update({ where: { id: consultorioId }, data: dados, select: CAMPOS })
    registrarAuditoria({ consultorioId, usuarioId, entidade: 'Consultorio', entidadeId: consultorioId, acao: 'WHATSAPP_CONFIGURACOES', detalhes: Object.keys(dados).join(', ') })
    return { ...c, podeEditar: true }
  })
}

/** Testar: manda uma mensagem pelo WhatsApp da clínica para o número informado. */
export function POST(req: NextRequest) {
  return rota(async () => {
    const { consultorioId } = await exigirAssistente('/ia', true)
    const { numero } = z.object({ numero: z.string().max(30) }).parse(await req.json())
    const destino = telefoneE164(numero)
    if (!destino) throw new ErroDeNegocio('Informe o número com DDD.')
    const instancia = await instanciaDo(consultorioId)
    if (!instancia) throw new ErroDeNegocio('Conecte o WhatsApp da clínica antes de testar.')
    await enviarTexto(instancia, destino, 'Teste do Diop: o WhatsApp da clínica está enviando mensagens. ✅')
    return { ok: true }
  })
}
