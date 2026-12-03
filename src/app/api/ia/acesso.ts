import { exigirTela, ErroPlanoInsuficiente, type Contexto } from '@/lib/tenant'
import { temIA, temRecurso } from '@/lib/planos'

export const MENSAGEM_ULTRA = 'O Assistente IA faz parte do plano Ultra. Veja em Cobrança como mudar de plano.'
export const MENSAGEM_IA = 'A IA no WhatsApp faz parte dos planos Pro + IA e Ultra. Veja em Cobrança como mudar de plano.'

/**
 * Toda rota do Assistente IA passa por aqui: tela liberada para o papel e
 * recurso do plano. A tela abre para todos (para mostrar que existe), mas
 * nada calcula nem chama a IA sem o recurso.
 *
 * `qualquerIA`: rotas que a recepção também usa (WhatsApp, Conversas, base,
 * agentes) abrem para o Pro + IA; o resto (lotes, análise) segue só Ultra.
 */
export async function exigirAssistente(tela: '/ia' | '/conversas' = '/ia', qualquerIA = false): Promise<Contexto> {
  const ctx = await exigirTela(tela)
  if (qualquerIA ? !temIA(ctx.plano) : !temRecurso(ctx.plano, 'iaPosVenda')) {
    throw new ErroPlanoInsuficiente(qualquerIA ? MENSAGEM_IA : MENSAGEM_ULTRA)
  }
  return ctx
}
