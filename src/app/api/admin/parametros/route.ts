import { NextRequest } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { exigirSuperAdmin } from '@/lib/tenant'
import { rota } from '@/lib/api'

/**
 * Parâmetros do SaaS: carência do bloqueio por inadimplência.
 *
 * shortcut: as colunas pix* de ParametrosSaas ficaram no banco sem uso (o PIX
 * manual saiu); apagar exige db push com perda de dados — tirar num deploy à parte.
 */
const parametrosSchema = z.object({
  diasCarencia: z.coerce.number().int().min(0).max(60),
})

export async function GET() {
  return rota(async () => {
    await exigirSuperAdmin()
    const p = await prisma.parametrosSaas.findUnique({ where: { id: 'unico' } })
    return { diasCarencia: p?.diasCarencia ?? 5 }
  })
}

export async function PATCH(req: NextRequest) {
  return rota(async () => {
    await exigirSuperAdmin()
    const dados = parametrosSchema.parse(await req.json())

    const valores = { diasCarencia: dados.diasCarencia }

    return prisma.parametrosSaas.upsert({
      where: { id: 'unico' },
      create: { id: 'unico', ...valores },
      update: valores,
    })
  })
}
