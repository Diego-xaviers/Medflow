import { randomBytes } from 'crypto'
import { prisma } from './prisma'
import { ErroDeNegocio } from './api'
import { notificar, equipeDoConsultorio, superAdmins } from './notificacoes'
import { statusAposSalvar } from './whatsappRegras'
import { provedorDoPlano, temIA, type PlanoNome } from './planos'
import { apagarInstanciaEvolution, criarInstanciaEvolution, ligarNumeroMeta } from './whatsappProvedor'

/**
 * Plano com IA pago. Z-API e Meta: a instância é criada à mão (aviso ao admin, prazo de 24 h).
 * Evolution: o Diop cria a instância sozinho quando a clínica abre a tela; aqui só libera o QR.
 * Idempotente: só avisa na primeira virada.
 */
export async function aoVirarUltraPago(consultorioId: string): Promise<void> {
  const atual = await prisma.consultorio.findUnique({ where: { id: consultorioId }, select: { plano: true } })
  if (atual && temIA(atual.plano as PlanoNome) && provedorDoPlano(atual.plano as PlanoNome) === 'EVOLUTION') {
    const { count } = await prisma.consultorio.updateMany({
      where: {
        id: consultorioId,
        OR: [
          { whatsappStatus: { in: ['SEM_INSTANCIA', 'EM_CONFIGURACAO'] } },
          // Z-API ou Meta que caiu: volta pelo QR da Evolution (quem segue conectado não é mexido).
          { whatsappStatus: 'DESCONECTADO', whatsappProvedor: { not: 'EVOLUTION' } },
        ],
      },
      // Limpa credenciais de outro provedor (ex.: veio do Ultra, a Z-API guarda id/token): a instância nova nasce no QR.
      data: {
        whatsappStatus: 'DESCONECTADO', whatsappProvedor: 'EVOLUTION', whatsappConfiguracaoDesde: null,
        whatsappInstanciaId: null, whatsappInstanciaToken: null, whatsappNumero: null,
      },
    })
    if (count > 0) {
      await notificar({
        usuarioIds: await equipeDoConsultorio(consultorioId),
        consultorioId,
        tipo: 'ASSISTENTE_IA',
        titulo: 'Seu Assistente IA está pronto. Conecte o WhatsApp da clínica lendo o código QR.',
        link: '/ia',
      })
    }
    return
  }
  const { count } = await prisma.consultorio.updateMany({
    where: { id: consultorioId, whatsappStatus: 'SEM_INSTANCIA' },
    data: { whatsappStatus: 'EM_CONFIGURACAO', whatsappConfiguracaoDesde: new Date() },
  })
  if (count === 0) return
  const c = await prisma.consultorio.findUnique({ where: { id: consultorioId }, select: { nome: true } })
  await notificar({
    usuarioIds: await superAdmins(),
    consultorioId: null,
    tipo: 'ASSISTENTE_IA',
    titulo: `Configurar WhatsApp da ${c?.nome ?? 'clínica'} (prazo de 24 h)`,
    link: `/admin?consultorio=${consultorioId}`,
  })
}

/**
 * Saiu do Ultra: nada mais sai. Não apaga id/token (a instância é cancelada à
 * mão), mas volta a SEM_INSTANCIA: assim o cron não tenta credenciais mortas e,
 * se voltar ao Ultra, `aoVirarUltraPago` pede a instância de novo.
 */
export async function aoSairDoUltra(consultorioId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const lotes = await tx.loteIA.findMany({ where: { consultorioId, status: 'APROVADO' }, select: { id: true } })
    const loteIds = lotes.map((l) => l.id)
    await tx.loteIA.updateMany({ where: { consultorioId, id: { in: loteIds } }, data: { status: 'PAUSADO' } })
    // Conversa que nunca enviou nada some, para o contato poder ganhar outra depois (contatoLoteId é único).
    await tx.conversaIA.deleteMany({
      where: {
        consultorioId,
        status: 'AGUARDANDO_ENVIO',
        aberturaEnviadaEm: null,
        mensagens: { none: {} },
        contatoLote: { is: { consultorioId, loteId: { in: loteIds } } },
      },
    })
    await tx.contatoLote.updateMany({
      where: { consultorioId, loteId: { in: loteIds }, status: 'LIBERADO', conversa: { is: null } },
      data: { status: 'AGUARDANDO', liberadoEm: null, enviarEm: null },
    })
    await tx.conversaIA.updateMany({
      where: { consultorioId, status: 'AGUARDANDO_ENVIO' },
      data: { status: 'ENCERRADA' },
    })
  })
  const antes = await prisma.consultorio.findUniqueOrThrow({
    where: { id: consultorioId },
    select: { whatsappProvedor: true, whatsappInstanciaId: true },
  })
  const evolution = antes.whatsappProvedor === 'EVOLUTION'
  if (evolution && antes.whatsappInstanciaId) {
    // Instância nossa: apaga direto. Se falhar, fica órfã na VPS sem enviar nada (o Diop esquece o token).
    await apagarInstanciaEvolution(antes.whatsappInstanciaId).catch((e) => console.error('[whatsapp] apagar instância Evolution:', e))
  }
  const c = await prisma.consultorio.update({
    where: { id: consultorioId },
    data: {
      iaPosVendaLigada: false, whatsappStatus: 'SEM_INSTANCIA', whatsappConfiguracaoDesde: null,
      ...(evolution && { whatsappInstanciaId: null, whatsappInstanciaToken: null, whatsappNumero: null }),
    },
    select: { nome: true },
  })
  if (evolution) return
  await notificar({
    usuarioIds: await superAdmins(),
    consultorioId: null,
    tipo: 'ASSISTENTE_IA',
    titulo: `Cancelar a instância do WhatsApp da ${c.nome}`,
    link: `/admin?consultorio=${consultorioId}`,
  })
}

/** URL do webhook; null se NEXTAUTH_URL não existe. Na Meta é uma só, para o app inteiro. */
export function urlDoWebhook(segredo: string | null, provedor: 'ZAPI' | 'META' | 'EVOLUTION' = 'ZAPI'): string | null {
  const base = process.env.NEXTAUTH_URL?.trim().replace(/\/+$/, '')
  if (provedor === 'META') return base ? `${base}/api/webhooks/meta` : null
  const pasta = provedor === 'EVOLUTION' ? 'evolution' : 'zapi'
  return base && segredo ? `${base}/api/webhooks/${pasta}/${segredo}` : null
}

/**
 * Evolution: cria a instância da clínica na primeira vez que ela abre a tela do QR.
 * O nome leva um sufixo aleatório para nunca colidir com uma instância antiga que ficou na VPS.
 */
export async function garantirInstanciaEvolution(consultorioId: string): Promise<{ id: string; token: string }> {
  const c = await prisma.consultorio.findUniqueOrThrow({
    where: { id: consultorioId },
    select: { whatsappInstanciaId: true, whatsappInstanciaToken: true, whatsappSegredoWebhook: true },
  })
  if (c.whatsappInstanciaId && c.whatsappInstanciaToken) return { id: c.whatsappInstanciaId, token: c.whatsappInstanciaToken }

  const segredo = c.whatsappSegredoWebhook ?? randomBytes(32).toString('hex')
  const url = urlDoWebhook(segredo, 'EVOLUTION')
  if (!url) throw new ErroDeNegocio('NEXTAUTH_URL não está definida: não dá para montar o webhook do WhatsApp.')
  const id = `diop-${consultorioId.slice(-8)}-${randomBytes(3).toString('hex')}`
  const token = await criarInstanciaEvolution(id, url)
  // Duas telas abertas ao mesmo tempo: só a primeira grava; a outra apaga a sua e usa a gravada.
  const { count } = await prisma.consultorio.updateMany({
    where: { id: consultorioId, whatsappInstanciaId: null },
    data: { whatsappProvedor: 'EVOLUTION', whatsappInstanciaId: id, whatsappInstanciaToken: token, whatsappSegredoWebhook: segredo },
  })
  if (count === 0) {
    await apagarInstanciaEvolution(id).catch((e) => console.error('[whatsapp] apagar instância duplicada:', e))
    return garantirInstanciaEvolution(consultorioId)
  }
  return { id, token }
}

export async function salvarInstancia(
  consultorioId: string,
  id: string,
  token: string,
  wabaId?: string
): Promise<{ urlWebhook: string | null }> {
  id = id.trim()
  token = token.trim()
  if (!id || !token) throw new ErroDeNegocio('Informe o ID e o token da instância')

  const atual = await prisma.consultorio.findUnique({
    where: { id: consultorioId },
    select: { plano: true, whatsappStatus: true, whatsappSegredoWebhook: true },
  })
  if (!atual) throw new ErroDeNegocio('Consultório não encontrado')
  if (!temIA(atual.plano as PlanoNome)) throw new ErroDeNegocio('Este consultório não está num plano com IA.')

  if (provedorDoPlano(atual.plano as PlanoNome) === 'EVOLUTION') throw new ErroDeNegocio('Neste plano o Diop cria a conexão sozinho: a clínica só lê o código QR no Assistente IA.')
  if (provedorDoPlano(atual.plano as PlanoNome) === 'META') return salvarNumeroMeta(consultorioId, id, token, wabaId?.trim() ?? '')

  // Mantém o segredo: a URL já colada na instância continua valendo.
  const segredo = atual.whatsappSegredoWebhook ?? randomBytes(32).toString('hex')
  const novoStatus = statusAposSalvar(atual.whatsappStatus)

  await prisma.consultorio.update({
    where: { id: consultorioId },
    data: {
      whatsappInstanciaId: id,
      whatsappInstanciaToken: token,
      whatsappSegredoWebhook: segredo,
      whatsappProvedor: 'ZAPI',
      whatsappStatus: novoStatus as any,
    },
  })

  if (novoStatus !== atual.whatsappStatus) {
    await notificar({
      usuarioIds: await equipeDoConsultorio(consultorioId),
      consultorioId,
      tipo: 'ASSISTENTE_IA',
      titulo: 'Seu Assistente IA está pronto. Conecte o WhatsApp da clínica.',
      link: '/ia',
    })
  }
  return { urlWebhook: urlDoWebhook(segredo) }
}

/** Meta: sem QR. Confere as credenciais na hora e já deixa conectado. */
async function salvarNumeroMeta(consultorioId: string, phoneNumberId: string, token: string, wabaId: string) {
  // Colado da Meta ou do chat vem com espaço/crase/caractere invisível; ID da Meta é só dígito.
  phoneNumberId = phoneNumberId.replace(/\D/g, '')
  wabaId = wabaId.replace(/\D/g, '')
  if (!/^\d+$/.test(phoneNumberId) || !/^\d+$/.test(wabaId)) {
    throw new ErroDeNegocio('Informe o ID do número e o ID da conta do WhatsApp Business (só números).')
  }
  let numero: string | null
  try {
    ;({ numero } = await ligarNumeroMeta(phoneNumberId, wabaId, token))
  } catch {
    throw new ErroDeNegocio('A Meta recusou esses dados. Confira o ID do número, o ID da conta e o token.')
  }
  const antes = await prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId }, select: { whatsappStatus: true } })
  await prisma.consultorio.update({
    where: { id: consultorioId },
    data: {
      whatsappProvedor: 'META', whatsappInstanciaId: phoneNumberId, whatsappInstanciaToken: token,
      whatsappStatus: 'CONECTADO', whatsappNumero: numero, whatsappConfiguracaoDesde: null,
    },
  })
  if (antes.whatsappStatus !== 'CONECTADO') {
    await notificar({
      usuarioIds: await equipeDoConsultorio(consultorioId),
      consultorioId,
      tipo: 'ASSISTENTE_IA',
      titulo: 'O WhatsApp oficial da clínica está conectado. Configure e ligue a recepção.',
      link: '/ia',
    })
  }
  return { urlWebhook: urlDoWebhook(null, 'META') }
}
