import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { prisma } from '@/lib/prisma'
import { rodadaRecepcao } from '@/lib/recepcao'

/**
 * Cron a cada 10 min (Schedule do Dokploy, ver README): follow-up dos leads que
 * pararam de responder e lembretes das consultas que a IA de recepção marcou.
 * Mesmo segredo do cron do WhatsApp.
 */
export const maxDuration = 300
export const dynamic = 'force-dynamic'

function segredoConfere(cabecalho: string | null) {
  const esperado = process.env.CRON_SECRET
  if (!esperado || !cabecalho) return false
  const a = Buffer.from(cabecalho)
  const b = Buffer.from(`Bearer ${esperado}`)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function GET(req: NextRequest) {
  if (!segredoConfere(req.headers.get('authorization'))) {
    return NextResponse.json({ erro: 'Não autorizado' }, { status: 401 })
  }
  // Lista entre consultórios: o único `where` sem `consultorioId`, de propósito.
  const consultorios = await prisma.consultorio.findMany({
    where: { whatsappStatus: 'CONECTADO', plano: { in: ['PRO_IA', 'ULTRA'] } },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  let enviadas = 0
  let erros = 0
  for (const c of consultorios) {
    try {
      const r = await rodadaRecepcao(c.id)
      enviadas += r.enviadas
      erros += r.erros
    } catch (erro) {
      console.error('[cron-recepcao]', c.id, erro)
      erros++
    }
  }
  return NextResponse.json({ consultorios: consultorios.length, enviadas, erros })
}
