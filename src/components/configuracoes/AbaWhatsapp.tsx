'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { Loader2, Plus, Send, X } from 'lucide-react'
import { fetcher, enviar } from '@/lib/fetcher'
import { numeroLegivel } from '@/lib/whatsappRegras'
import CartaoWhatsapp from '@/components/ia/CartaoWhatsapp'

type Config = {
  whatsappIdentificarAtendente: boolean
  iaPausaTemporaria: boolean
  recepcaoReabrirLead: boolean
  whatsappModoTeste: boolean
  whatsappNumerosTeste: string[]
  whatsappNumerosAviso: string[]
  podeEditar: boolean
}
type Ajuste = Partial<Omit<Config, 'podeEditar'>>

const URL = '/api/configuracoes/whatsapp'

/** Aba WhatsApp das Configurações: a conta conectada e como a IA e a equipe usam o número. */
export default function AbaWhatsapp() {
  const { data: zap, mutate: recarregarZap } = useSWR('/api/ia/whatsapp', fetcher)
  const { data: cfg, mutate } = useSWR<Config>(URL, fetcher)
  const [erro, setErro] = useState<string | null>(null)

  async function salvar(ajuste: Ajuste) {
    setErro(null)
    try {
      await mutate(await enviar(URL, 'PATCH', ajuste), { revalidate: false })
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não deu certo agora.')
    }
  }

  if (!zap || !cfg) {
    return <div className="space-y-5"><div className="esqueleto h-[180px]" /><div className="esqueleto h-[300px]" /></div>
  }
  const pode = cfg.podeEditar
  const conectado = zap.status === 'CONECTADO'

  return (
    <div className="space-y-5">
      <CartaoWhatsapp whatsapp={zap} aoMudar={() => recarregarZap()} aoConectar={() => recarregarZap()} />

      {conectado && (
        <section className="cartao p-5 space-y-4">
          <Testar />
          <Opcao titulo="Modo teste" pode={pode} ligado={cfg.whatsappModoTeste}
            aoMudar={(v) => salvar({ whatsappModoTeste: v })}
            texto="A IA de recepção só atende os números de teste abaixo. Os outros contatos chegam na caixa de conversas sem resposta da IA.">
            <Numeros numeros={cfg.whatsappNumerosTeste} pode={pode} rotulo="Número de teste"
              aoMudar={(lista) => salvar({ whatsappNumerosTeste: lista })} />
          </Opcao>
        </section>
      )}

      <section className="cartao divide-y divide-neutro-100 dark:divide-neutro-800">
        <Opcao titulo="Identificar o atendente na mensagem" pode={pode} ligado={cfg.whatsappIdentificarAtendente}
          aoMudar={(v) => salvar({ whatsappIdentificarAtendente: v })}
          texto="O nome de quem responde pelo Diop vai em negrito no começo da mensagem. Ajuda o paciente a saber com quem fala quando várias pessoas usam o mesmo número." />
        <Opcao titulo="Pausa temporária da IA" pode={pode} ligado={cfg.iaPausaTemporaria}
          aoMudar={(v) => salvar({ iaPausaTemporaria: v })}
          texto={cfg.iaPausaTemporaria
            ? 'Quando a equipe responde, a IA pausa por 30 minutos. Depois disso, a próxima mensagem do contato volta para a IA.'
            : 'Responder manualmente assume a conversa de vez: a IA só volta quando você devolver o atendimento.'} />
        <Opcao titulo="Reabrir a conversa quando o lead voltar" pode={pode} ligado={cfg.recepcaoReabrirLead}
          aoMudar={(v) => salvar({ recepcaoReabrirLead: v })}
          texto="Quando um lead do anúncio volta a escrever depois de a conversa ser encerrada, a recepção abre uma conversa nova e a IA reassume o atendimento." />
      </section>

      <section className="cartao p-5">
        <h2 className="titulo-secao">Números adicionais de aviso</h2>
        <p className="text-[12.5px] text-neutro-500 mt-1 mb-3">
          Além do sino do Diop, estes números recebem no WhatsApp os avisos de agendamento feito pela IA e de conversa passada para a equipe.
        </p>
        <Numeros numeros={cfg.whatsappNumerosAviso} pode={pode} rotulo="Novo número"
          vazio="Nenhum número adicional. Os avisos ficam só no sino do Diop."
          aoMudar={(lista) => salvar({ whatsappNumerosAviso: lista })} />
        <p className="text-[11.5px] text-neutro-400 mt-3">
          O próprio número da clínica não recebe avisos: a conta não manda mensagem para si mesma. Cada número é uma mensagem a mais por aviso.
        </p>
      </section>

      {erro && <p className="text-[12px] text-amber-600 dark:text-amber-400">{erro}</p>}
    </div>
  )
}

function Opcao({ titulo, texto, ligado, pode, aoMudar, children }: {
  titulo: string; texto: string; ligado: boolean; pode: boolean; aoMudar: (v: boolean) => void; children?: React.ReactNode
}) {
  return (
    <div className="p-5 first:pt-5">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold">{titulo}</p>
          <p className="text-[12.5px] text-neutro-500 mt-0.5">{texto}</p>
        </div>
        <button type="button" role="switch" aria-checked={ligado} aria-label={titulo} disabled={!pode}
          onClick={() => aoMudar(!ligado)} className="shrink-0 disabled:opacity-60">
          <span className={`flex w-9 h-5 items-center rounded-full p-0.5 ${ligado ? 'bg-brand-500 justify-end' : 'bg-neutro-300 dark:bg-neutro-700'}`}>
            <span className="w-4 h-4 rounded-full bg-white shadow-sm" />
          </span>
        </button>
      </div>
      {children && <div className="mt-3">{children}</div>}
    </div>
  )
}

function Numeros({ numeros, pode, rotulo, vazio, aoMudar }: {
  numeros: string[]; pode: boolean; rotulo: string; vazio?: string; aoMudar: (lista: string[]) => void
}) {
  const [novo, setNovo] = useState('')
  return (
    <div className="space-y-2">
      {numeros.length === 0 && vazio && <p className="text-[12.5px] text-neutro-400">{vazio}</p>}
      <ul className="flex flex-wrap gap-2">
        {numeros.map((n) => (
          <li key={n} className="flex items-center gap-1.5 rounded-lg bg-neutro-100 dark:bg-neutro-800 px-2.5 py-1 text-[12.5px] numerico">
            {numeroLegivel(n)}
            {pode && (
              <button type="button" aria-label={`Remover ${numeroLegivel(n)}`} onClick={() => aoMudar(numeros.filter((x) => x !== n))}
                className="text-neutro-400 hover:text-neutro-700"><X size={13} /></button>
            )}
          </li>
        ))}
      </ul>
      {pode && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (novo.trim()) { aoMudar([...numeros, novo]); setNovo('') } }}>
          <input className="campo max-w-[240px]" placeholder="(00) 00000-0000" aria-label={rotulo} value={novo} onChange={(e) => setNovo(e.target.value)} />
          <button type="submit" className="btn-suave text-[12.5px]"><Plus size={14} /> Adicionar</button>
        </form>
      )}
    </div>
  )
}

function Testar() {
  const [numero, setNumero] = useState('')
  const [estado, setEstado] = useState<'livre' | 'enviando' | 'ok' | string>('livre')
  async function testar(e: React.FormEvent) {
    e.preventDefault()
    setEstado('enviando')
    try {
      await enviar(URL, 'POST', { numero })
      setEstado('ok')
    } catch (erro) {
      setEstado(erro instanceof Error ? erro.message : 'Não deu certo agora.')
    }
  }
  return (
    <form onSubmit={testar}>
      <p className="text-[13.5px] font-semibold">Testar o envio</p>
      <p className="text-[12.5px] text-neutro-500 mt-0.5 mb-2">Manda uma mensagem de teste pelo WhatsApp da clínica para o número que você informar.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="campo max-w-[240px]" required placeholder="(00) 00000-0000" aria-label="Número para o teste"
          value={numero} onChange={(e) => setNumero(e.target.value)} />
        <button type="submit" disabled={estado === 'enviando'} className="btn-suave text-[12.5px]">
          {estado === 'enviando' ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Testar
        </button>
        {estado === 'ok' && <span className="text-[12px] text-brand-600">Mensagem enviada.</span>}
        {estado !== 'livre' && estado !== 'ok' && estado !== 'enviando' && <span className="text-[12px] text-amber-600">{estado}</span>}
      </div>
    </form>
  )
}
