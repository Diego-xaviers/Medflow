import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { receberEvento } from '@/lib/conversasServidor'
import { lerEventoEvolution } from '@/lib/whatsappProvedor'

/**
 * Webhook da Evolution (Pro + IA): mensagens recebidas, conexão e desconexão.
 *
 * Sem sessão — quem chama é o provedor. O consultório sai do segredo da URL
 * (32 bytes aleatórios, então o `findUnique` não dá timing útil), nunca do
 * corpo. Responde 200 para evento conhecido ou ignorado; 500 só quando a
 * mensagem ainda não foi gravada, para o provedor tentar de novo (o reenvio
 * é barrado pelo `idProvedor`).
 */
export const maxDuration = 60
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, { params }: { params: { segredo: string } }) {
  const consultorio = await prisma.consultorio.findUnique({
    where: { whatsappSegredoWebhook: params.segredo },
    select: { id: true },
  })
  if (!consultorio) return NextResponse.json({ erro: 'Não encontrado' }, { status: 404 })

  const corpo = await req.json().catch(() => undefined)
  if (corpo === undefined) return NextResponse.json({ ok: true, ignorado: true })

  const evento = lerEventoEvolution(corpo)
  // Só metadados (nada de texto ou número): mostra nos logs se a Evolution está chegando e por que ignorou.
  const c = corpo as { event?: unknown; data?: { key?: { remoteJid?: unknown } } } | null
  const jid = c?.data?.key?.remoteJid
  console.log('[webhook-evolution]', consultorio.id, c?.event, evento.tipo, typeof jid === 'string' ? jid.slice(jid.indexOf('@')) : '')
  try {
    await receberEvento(consultorio.id, evento)
  } catch (erro) {
    console.error('[webhook-evolution]', consultorio.id, evento.tipo, erro)
    return NextResponse.json({ erro: 'Falha ao processar' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, ...(evento.tipo === 'IGNORAR' && { ignorado: true }) })
}
