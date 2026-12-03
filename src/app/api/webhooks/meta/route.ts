import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { receberEvento } from '@/lib/conversasServidor'
import { assinaturaMetaValida, lerEventosMeta } from '@/lib/whatsappProvedor'

/**
 * Webhook da API oficial do WhatsApp (Meta), um só para todas as clínicas do Pro + IA.
 *
 * GET: verificação da Meta ao cadastrar a URL (hub.verify_token = META_WEBHOOK_VERIFY_TOKEN).
 * POST: só com a assinatura do app (META_APP_SECRET) válida. A clínica sai do
 * phone_number_id, nunca de outro campo do corpo. 500 só quando algo não foi
 * gravado, para a Meta reenviar (o reenvio é barrado pelo `idProvedor`).
 */
export const maxDuration = 60
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams
  const esperado = process.env.META_WEBHOOK_VERIFY_TOKEN
  if (esperado && p.get('hub.mode') === 'subscribe' && p.get('hub.verify_token') === esperado) {
    return new NextResponse(p.get('hub.challenge') ?? '', { status: 200, headers: { 'Content-Type': 'text/plain' } })
  }
  return NextResponse.json({ erro: 'Não autorizado' }, { status: 403 })
}

export async function POST(req: NextRequest) {
  const cru = await req.text()
  if (!assinaturaMetaValida(cru, req.headers.get('x-hub-signature-256'), process.env.META_APP_SECRET)) {
    return NextResponse.json({ erro: 'Assinatura inválida' }, { status: 401 })
  }
  let corpo: unknown
  try {
    corpo = JSON.parse(cru)
  } catch {
    return NextResponse.json({ ok: true, ignorado: true })
  }

  let falhou = false
  for (const { phoneNumberId, evento } of lerEventosMeta(corpo)) {
    const consultorio = await prisma.consultorio.findFirst({
      where: { whatsappProvedor: 'META', whatsappInstanciaId: phoneNumberId },
      select: { id: true },
    })
    if (!consultorio) continue
    try {
      await receberEvento(consultorio.id, evento)
    } catch (erro) {
      falhou = true
      console.error('[webhook-meta]', consultorio.id, erro)
    }
  }
  return falhou ? NextResponse.json({ erro: 'Falha ao processar' }, { status: 500 }) : NextResponse.json({ ok: true })
}
