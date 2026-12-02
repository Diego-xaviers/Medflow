'use client'

import { useEffect, useRef, useState } from 'react'
import { SessionProvider } from 'next-auth/react'
import Moldura from '@/components/Moldura'
import { SESSAO_DEMO } from '@/lib/demo'
import { BASE_APP, telaDaUrl } from '@/lib/rotas'
import { AvisoSoLeitura, ForaDoDemo, TELAS_DEMO, useApiDemo } from './plumbing'

/**
 * O sistema inteiro rodando DENTRO da vitrine, sem login e sem banco.
 *
 * Por que embutido e não num `<iframe src="/demo">`, que seria mais simples:
 * em deploy de preview a Vercel protege as URLs e responde ao pedido do
 * iframe com um redirect para a tela de SSO dela — que vem com
 * `X-Frame-Options: DENY`. O navegador recusa desenhar e sobra um quadro
 * branco. Embutido não há segundo documento, então não há o que recusar, e
 * funciona igual em preview e em produção.
 *
 * O preço é mexer em duas coisas que a moldura assume:
 *   - navegação: o menu aponta para `/app/...`, e aqui vira estado interno,
 *     senão o clique arrancaria o visitante da vitrine;
 *   - altura: `h-screen`/`min-h-screen` olham a janela, e aqui o sistema vive
 *     numa caixa de altura fixa. Resolvido pelo CSS abaixo, que só vale
 *     dentro deste quadro.
 */
/**
 * Largura em que o sistema é desenhado dentro do quadro, depois reduzida por
 * `scale` para caber.
 *
 * Os pontos de quebra do Tailwind olham a JANELA, não a caixa. Então o
 * sistema é desenhado na largura que esses pontos acreditam ter: no desktop,
 * 1440 (o visitante vê a proporção do monitor); no celular/tablet, a largura
 * da própria tela — e aí aparece o layout de celular do sistema, com gaveta,
 * só um pouco reduzido para caber no quadro, em vez de um desktop encolhido
 * e ilegível.
 */
const LARGURA_DESKTOP = 1440
const INICIO_DESKTOP = 1024 // o `lg` do Tailwind, onde o menu deixa de ser gaveta

function larguraDoDesenho() {
  return window.innerWidth < INICIO_DESKTOP ? window.innerWidth : LARGURA_DESKTOP
}

export default function SistemaDemo() {
  const [tela, setTela] = useState('')
  const [avisando, setAvisando] = useState(false)
  const [desenho, setDesenho] = useState({ largura: LARGURA_DESKTOP, escala: 1 })
  const avisoRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const caixaRef = useRef<HTMLDivElement>(null)
  const molduraRef = useRef<HTMLDivElement>(null)

  const pronto = useApiDemo(() => {
    setAvisando(true)
    if (avisoRef.current) clearTimeout(avisoRef.current)
    avisoRef.current = setTimeout(() => setAvisando(false), 4000)
  })

  // Trocou de tela: volta o quadro para o topo. Sem isto, quem estava no fim
  // do Financeiro abre a Agenda já no meio dela.
  useEffect(() => {
    caixaRef.current?.scrollTo({ top: 0 })
  }, [tela])

  // Quanto é preciso encolher para a largura do desenho caber no quadro.
  useEffect(() => {
    const no = molduraRef.current
    if (!no) return

    const medir = () => {
      const largura = larguraDoDesenho()
      setDesenho({ largura, escala: Math.min(1, no.clientWidth / largura) })
    }
    medir()

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', medir)
      return () => window.removeEventListener('resize', medir)
    }
    const observador = new ResizeObserver(medir)
    observador.observe(no)
    return () => observador.disconnect()
  }, [])

  /**
   * O menu é o mesmo do sistema, com href para `/app`. Em vez de duplicar o
   * menu só para trocar o link, o clique é desviado aqui.
   */
  function aoClicar(e: React.MouseEvent<HTMLDivElement>) {
    const alvo = (e.target as HTMLElement).closest('a')
    if (!alvo) return

    const href = alvo.getAttribute('href') ?? ''
    if (!href.startsWith(BASE_APP)) return

    e.preventDefault()
    const chave = telaDaUrl(href.split('?')[0]).replace(/^\//, '')
    setTela(chave)
  }

  const Tela = TELAS_DEMO[tela]

  return (
    <div className="relative">
      {/* Só dentro do quadro: o sistema passa a medir a caixa, não a janela. */}
      <style>{`
        .quadro-demo .h-screen { height: 100% !important; }
        .quadro-demo .min-h-screen { min-height: 100% !important; }
      `}</style>

      <div
        ref={molduraRef}
        className="relative h-[620px] sm:h-[680px] overflow-hidden bg-white dark:bg-neutro-950"
      >
        {/* Camada que encolhe e não rola. Por ter transform, ela vira a
            "janela" dos elementos `fixed` do sistema (gaveta, modais): ficam
            presos ao quadro e não somem quando o conteúdo é rolado. */}
        <div
          className="absolute top-0 left-0"
          style={{
            width: desenho.largura,
            // A caixa encolhe junto, então a altura em pixels "de verdade"
            // precisa crescer na mesma proporção para preencher o quadro.
            height: `${100 / desenho.escala}%`,
            transform: `scale(${desenho.escala})`,
            transformOrigin: 'top left',
          }}
        >
        <div
          ref={caixaRef}
          onClickCapture={aoClicar}
          className="quadro-demo h-full overflow-y-auto overflow-x-hidden bg-white dark:bg-neutro-950"
        >
          {pronto ? (
            <SessionProvider session={SESSAO_DEMO as never} refetchOnWindowFocus={false}>
              <Moldura>{Tela ? <Tela /> : <ForaDoDemo />}</Moldura>
            </SessionProvider>
          ) : (
            <div className="h-full grid place-items-center">
              <p className="text-[13px] text-neutro-400">Abrindo a demonstração…</p>
            </div>
          )}
        </div>
        </div>
      </div>

      <AvisoSoLeitura visivel={avisando} />
    </div>
  )
}
