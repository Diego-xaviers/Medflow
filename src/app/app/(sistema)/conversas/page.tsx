'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Fragment, Suspense, useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import { ArrowLeft, MessageSquare, RefreshCw, Search, Send, Trash2 } from 'lucide-react'
import { ACOES, TRANSICOES, exemploConversa, type Aba, type Acao, type Detalhe, type Lista, type Mensagem } from '@/lib/caixaConversas'
import { enviar, fetcher } from '@/lib/fetcher'
import { FUNCAO } from '@/components/ia/CartaoAgente'
import type { StatusConversa } from '@prisma/client'

const ABAS = { todas: 'Todas', ia: 'IA', equipe: 'Equipe', resolvidas: 'Resolvidas' } as const
const ROTULOS = { assumir: 'Assumir', devolver: 'Devolver para a IA', resolver: 'Resolver' }
const ESTADOS: Record<StatusConversa, string> = {
  ABERTA: 'IA atendendo', AGUARDANDO_ENVIO: 'Aguardando envio', COM_EQUIPE: 'Com a equipe',
  ENCERRADA: 'Encerrada', RESOLVIDA: 'Resolvida', SEM_RESPOSTA: 'Sem resposta',
}
const iaAtuando = (status: StatusConversa) => status === 'ABERTA' || status === 'AGUARDANDO_ENVIO'
const hora = (em: string) => new Date(em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const autor = (m: Mensagem) => m.autorNome ?? (m.autor === 'IA' ? 'IA' : 'Equipe')

/** Como o WhatsApp: hora se for hoje, "Ontem", ou a data. */
function quando(em: string, comHora: boolean) {
  const d = new Date(em)
  const dias = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(em).setHours(0, 0, 0, 0)) / 86_400_000)
  if (dias === 0) return comHora ? hora(em) : 'Hoje'
  if (dias === 1) return 'Ontem'
  return d.toLocaleDateString('pt-BR', dias < 7 ? { weekday: 'long' } : { day: '2-digit', month: '2-digit', year: 'numeric' })
}

export default function Conversas() {
  return <Suspense fallback={<p className="p-4">Carregando conversas…</p>}><Caixa /></Suspense>
}

function Caixa() {
  const params = useSearchParams()
  const selecionada = params.get('id') ?? ''
  const [aba, setAba] = useState<Aba>('todas')
  const [busca, setBusca] = useState('')
  const [id, selecionar] = useState(selecionada)
  useEffect(() => selecionar(selecionada), [selecionada])
  const lista = useSWR<Lista>(`/api/conversas?aba=${aba}&q=${encodeURIComponent(busca)}`, fetcher, { refreshInterval: 10000 })
  const previa = lista.data?.liberado === false
  const detalhe = useSWR<Detalhe>(id && lista.data?.liberado ? '/api/conversas/' + encodeURIComponent(id) : null, fetcher, { refreshInterval: 10000 })
  const conversa = previa && id === exemploConversa.id ? exemploConversa : detalhe.data
  const atualizar = async () => { await Promise.all([lista.mutate(), detalhe.mutate()]) }

  return <main className="sm:p-4 max-w-[1600px]">
    {previa && <div className="cartao p-4 mb-3 text-sm">Veja um exemplo de atendimento. As conversas da clínica fazem parte do plano Ultra. <Link className="underline" href="/app/cobranca">Ver planos</Link></div>}
    <div className="grid md:grid-cols-[minmax(300px,30%)_1fr] overflow-hidden sm:rounded-xl sm:border border-neutro-200/70 dark:border-neutro-800 shadow-suave
      h-[calc(100dvh-60px)] sm:h-[calc(100dvh-65px-2rem)] bg-white dark:bg-[#111b21] text-[#111b21] dark:text-[#e9edef]">
      <section aria-label="Lista de conversas" className={`min-w-0 min-h-0 flex-col md:border-r border-[#e9edef] dark:border-[#222d34] ${id ? 'hidden md:flex' : 'flex'}`}>
        <header className="h-[60px] shrink-0 px-4 flex items-center justify-between bg-[#f0f2f5] dark:bg-[#202c33]">
          <h1 className="font-semibold text-lg flex items-center gap-2"><MessageSquare size={20} className="text-[#00a884]" /> Conversas</h1>
          <button className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#54656f] dark:text-[#aebac1]" aria-label="Atualizar conversas" onClick={() => void atualizar()}><RefreshCw size={18} /></button>
        </header>
        <div className="px-3 pt-2 pb-1">
          <label className="flex items-center gap-3 rounded-lg px-3 h-9 bg-[#f0f2f5] dark:bg-[#202c33] text-[#54656f] dark:text-[#aebac1]">
            <Search size={16} aria-hidden />
            <input className="min-w-0 flex-1 bg-transparent outline-none text-sm text-[#111b21] dark:text-[#e9edef] placeholder:text-[#667781] dark:placeholder:text-[#8696a0]"
              aria-label="Buscar por nome ou telefone" placeholder="Pesquisar nome ou telefone" maxLength={80} value={busca}
              onChange={e => { setBusca(e.target.value); selecionar('') }} />
          </label>
        </div>
        <div className="px-3 py-2 flex flex-wrap gap-2">{(Object.keys(ABAS) as Aba[]).map(a =>
          <button key={a} aria-pressed={aba === a} onClick={() => { setAba(a); selecionar('') }}
            className={`rounded-full px-3 py-1 text-sm transition-colors ${aba === a
              ? 'bg-[#d9fdd3] text-[#008069] dark:bg-[#0a332c] dark:text-[#00a884]'
              : 'bg-[#f0f2f5] text-[#54656f] hover:bg-[#e9edef] dark:bg-[#202c33] dark:text-[#8696a0]'}`}>
            {ABAS[a]} {lista.data?.contadores[a] ?? ''}
          </button>)}</div>
        <div className="flex-1 min-h-0 overflow-y-auto">
          {lista.error && <p role="alert" className="p-4 text-sm">{lista.error.message}</p>}
          {lista.isLoading && <p className="p-4 text-sm text-[#667781]">Carregando conversas…</p>}
          {lista.data?.itens.length === 0 && <p className="p-4 text-sm text-[#667781]">Nenhuma conversa encontrada.</p>}
          {lista.data?.itens.map(c =>
            <button key={c.id} onClick={() => selecionar(c.id)} aria-pressed={c.id === id}
              className={`flex w-full items-center gap-3 pl-3 text-left transition-colors ${c.id === id
                ? 'bg-[#f0f2f5] dark:bg-[#2a3942]' : 'hover:bg-[#f5f6f6] dark:hover:bg-[#202c33]'}`}>
              <Avatar key={c.foto} nome={c.primeiroNome} foto={c.foto} tamanho={49} />
              <span className="min-w-0 flex-1 py-3 pr-4 border-b border-[#e9edef] dark:border-[#222d34]">
                <span className="flex justify-between items-center gap-2">
                  <span className="flex items-center gap-1 min-w-0"><strong className="font-medium truncate">{c.primeiroNome}</strong>{iaAtuando(c.status) && <SeloIA />}</span>
                  <small className={`shrink-0 text-xs ${c.aguardandoEquipe ? 'text-[#00a884] font-medium' : 'text-[#667781] dark:text-[#8696a0]'}`}>
                    {c.ultimaMensagem && quando(c.ultimaMensagem.em, true)}</small>
                </span>
                <span className="flex justify-between items-center gap-2 mt-0.5">
                  <span className="truncate text-sm text-[#667781] dark:text-[#8696a0]">
                    {c.ultimaMensagem ? (c.ultimaMensagem.autor === 'PACIENTE' ? '' : autor(c.ultimaMensagem) + ': ') + c.ultimaMensagem.texto : ESTADOS[c.status]}
                  </span>
                  {c.aguardandoEquipe && <span className="shrink-0 rounded-full bg-[#25d366] text-white text-[11px] font-semibold px-1.5 py-px">Equipe</span>}
                </span>
                <span className="block text-xs text-[#667781] dark:text-[#8696a0] mt-0.5">{c.telefoneMascarado} · {FUNCAO[c.tipo]}</span>
              </span>
            </button>)}
        </div>
      </section>
      <section aria-label="Conversa selecionada" className={`min-w-0 min-h-0 flex-col ${id ? 'flex' : 'hidden md:flex'}`}>
        {detalhe.error && <p role="alert" className="p-4">{detalhe.error.message}</p>}
        {conversa ? <Atendimento key={conversa.id} c={conversa} previa={previa} atualizar={atualizar} voltar={() => selecionar('')} /> :
          <div className="flex-1 grid place-items-center text-center p-8 bg-[#f0f2f5] dark:bg-[#222e35] border-b-[6px] border-[#25d366]">
            <div>
              <MessageSquare size={56} className="mx-auto text-[#00a884] mb-4" aria-hidden />
              <p className="text-2xl font-light text-[#41525d] dark:text-[#e9edef]">{id ? 'Carregando conversa…' : 'Conversas da clínica'}</p>
              {!id && <p className="text-sm text-[#667781] dark:text-[#8696a0] mt-2">Selecione uma conversa para ver as mensagens e responder.</p>}
            </div>
          </div>}
      </section>
    </div>
  </main>
}

/** Foto do WhatsApp; sem foto ou com link expirado, a inicial. */
function Avatar({ nome, foto, tamanho }: { nome: string; foto: string | null; tamanho: number }) {
  const [quebrou, setQuebrou] = useState(false)
  const estilo = { width: tamanho, height: tamanho }
  if (foto && !quebrou) {
    return <img src={foto} alt="" style={estilo} className="shrink-0 rounded-full object-cover" referrerPolicy="no-referrer" onError={() => setQuebrou(true)} />
  }
  return <span aria-hidden style={{ ...estilo, fontSize: tamanho * 0.4 }}
    className="shrink-0 rounded-full grid place-items-center bg-[#dfe5e7] text-[#54656f] dark:bg-[#6a7175] dark:text-[#cfd4d6] font-medium">{nome[0]?.toUpperCase()}</span>
}

const BICOS = Array.from({ length: 12 }, (_, i) => [12 + 8 * Math.cos((i * Math.PI) / 6), 12 + 8 * Math.sin((i * Math.PI) / 6)])

/** Selo azul recortado com "IA": a IA está atendendo esta conversa. */
function SeloIA({ tamanho = 20 }: { tamanho?: number }) {
  return <svg viewBox="0 0 24 24" width={tamanho} height={tamanho} role="img" aria-label="IA atendendo" className="shrink-0">
    <title>IA atendendo esta conversa</title>
    <g fill="#1d9bf0"><circle cx="12" cy="12" r="8.5" />{BICOS.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3" />)}</g>
    <text x="12" y="15.1" textAnchor="middle" fontSize="8.5" fontWeight="800" fill="#fff" fontFamily="system-ui, sans-serif">IA</text>
  </svg>
}

function Atendimento({ c, previa, atualizar, voltar }: { c: Detalhe; previa: boolean; atualizar: () => Promise<void>; voltar: () => void }) {
  const [texto, setTexto] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const historico = useRef<HTMLDivElement>(null)
  const acompanha = useRef(true)
  useEffect(() => {
    if (acompanha.current && historico.current) historico.current.scrollTop = historico.current.scrollHeight
  }, [c.mensagens.length])
  const url = '/api/conversas/' + encodeURIComponent(c.id)
  async function executar(acao: Acao | 'enviar' | { apagar: string }) {
    if (ocupado || previa) return
    if (typeof acao === 'object' && !confirm('Apagar esta mensagem para todos?')) return
    setOcupado(true)
    setErro('')
    try {
      if (acao === 'enviar') {
        await enviar(url + '/mensagens', 'POST', { texto })
        setTexto('')
      } else if (typeof acao === 'object') await enviar(url + '/mensagens/' + encodeURIComponent(acao.apagar), 'DELETE')
      else await enviar(url, 'PATCH', { acao })
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao atualizar a conversa.')
    } finally {
      try { await atualizar() } finally { setOcupado(false) }
    }
  }
  const podeEscrever = !previa && c.conectado && c.aceitaContato && ['ABERTA', 'COM_EQUIPE'].includes(c.status)
  return <>
    <header className="h-[60px] shrink-0 px-3 flex items-center gap-3 bg-[#f0f2f5] dark:bg-[#202c33] border-l border-transparent">
      <button className="md:hidden p-1.5 -ml-1 rounded-full text-[#54656f] dark:text-[#aebac1]" aria-label="Voltar para a lista" onClick={voltar}><ArrowLeft size={20} /></button>
      <Avatar key={c.foto} nome={c.primeiroNome} foto={c.foto} tamanho={40} />
      <div className="min-w-0 flex-1">
        <h2 className="font-medium flex items-center gap-1 truncate">{c.primeiroNome}{iaAtuando(c.status) && <SeloIA />}</h2>
        <p className="text-xs text-[#667781] dark:text-[#8696a0] truncate">{c.telefone} · {FUNCAO[c.tipo]} · {ESTADOS[c.status]}</p>
      </div>
      <div className="flex flex-wrap justify-end gap-1.5">{ACOES.filter(a => TRANSICOES[a].de.includes(c.status)).map(a =>
        <button key={a} disabled={ocupado || previa || (a === 'devolver' && (!c.aceitaContato || !c.iaElegivel))}
          className="rounded-full px-3 py-1 text-xs font-medium border border-[#d1d7db] dark:border-[#3b4a54] text-[#008069] dark:text-[#00a884] bg-white dark:bg-[#111b21]
            hover:bg-[#f5f6f6] dark:hover:bg-[#2a3942] disabled:opacity-40" onClick={() => executar(a)}>{ROTULOS[a]}</button>)}</div>
    </header>
    <div ref={historico} role="log" aria-label="Mensagens" onScroll={e => {
      const lista = e.currentTarget
      acompanha.current = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 80
    }} className="flex-1 min-h-0 overflow-y-auto px-[5%] py-3 flex flex-col gap-0.5 bg-[#efeae2] dark:bg-[#0b141a]
      [background-image:radial-gradient(rgba(0,0,0,0.035)_1px,transparent_1px)] dark:[background-image:radial-gradient(rgba(255,255,255,0.03)_1px,transparent_1px)] [background-size:18px_18px]">
      {c.mensagens.map((m, i) => {
        const anterior = c.mensagens[i - 1]
        const novoDia = !anterior || new Date(anterior.em).toDateString() !== new Date(m.em).toDateString()
        const daClinica = m.autor !== 'PACIENTE'
        const inicioDoBloco = novoDia || !anterior || (anterior.autor === 'PACIENTE') !== !daClinica || autor(anterior) !== autor(m)
        return <Fragment key={m.id}>
          {novoDia && <span className="self-center my-2 rounded-lg px-3 py-1 text-xs uppercase tracking-wide shadow-sm bg-white text-[#54656f] dark:bg-[#182229] dark:text-[#8696a0]">
            {quando(m.em, false)}</span>}
          <div className={`group relative max-w-[min(85%,640px)] rounded-lg px-2.5 pt-1.5 pb-1 shadow-sm text-sm ${inicioDoBloco ? 'mt-2' : ''}
            ${daClinica
              ? `self-end bg-[#d9fdd3] dark:bg-[#005c4b] ${inicioDoBloco ? 'rounded-tr-none' : ''}`
              : `self-start bg-white dark:bg-[#202c33] ${inicioDoBloco ? 'rounded-tl-none' : ''}`}`}>
            {daClinica && inicioDoBloco && <span className="flex items-center gap-1 text-xs font-medium text-[#008069] dark:text-[#53bdeb] mb-0.5">
              {m.autor === 'IA' && <SeloIA tamanho={16} />}{autor(m)}</span>}
            <span className={`whitespace-pre-wrap break-words ${m.apagada ? 'italic text-[#667781] dark:text-[#8696a0]' : ''}`}>{m.texto}</span>
            <span className="float-right ml-3 mt-1.5 flex items-center gap-1 text-[11px] leading-none text-[#667781] dark:text-[#ffffff99]">
              {m.podeApagar && <button type="button" aria-label="Apagar para todos" disabled={ocupado} onClick={() => void executar({ apagar: m.id })}
                className="md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 hover:text-red-600"><Trash2 size={12} /></button>}
              {hora(m.em)}
            </span>
          </div>
        </Fragment>
      })}
      {c.motivoEquipe && <span className="self-center mt-3 max-w-[85%] text-center rounded-lg px-3 py-1.5 text-xs shadow-sm bg-[#ffeecd] text-[#54656f] dark:bg-[#182229] dark:text-[#ffd279]">
        Encaminhada para a equipe · {c.motivoEquipe}</span>}
    </div>
    {erro && <p role="alert" className="px-4 py-2 text-sm text-amber-700 bg-[#f0f2f5] dark:bg-[#202c33]">{erro}</p>}
    <form className="shrink-0 flex items-center gap-2 px-3 py-2.5 bg-[#f0f2f5] dark:bg-[#202c33]"
      onSubmit={e => { e.preventDefault(); if (podeEscrever && texto.trim()) void executar('enviar') }}>
      <input className="min-w-0 flex-1 rounded-lg px-4 h-10 text-sm outline-none bg-white dark:bg-[#2a3942] placeholder:text-[#667781] dark:placeholder:text-[#8696a0] disabled:opacity-60"
        aria-label="Resposta da equipe" disabled={!podeEscrever || ocupado} value={texto} maxLength={1000} onChange={e => setTexto(e.target.value)}
        placeholder={previa ? 'Conversa de exemplo' : !c.conectado ? 'Conecte o WhatsApp para responder por aqui' : podeEscrever ? 'Digite uma mensagem' : 'Envio indisponível nesta conversa'} />
      <button className="shrink-0 w-10 h-10 rounded-full grid place-items-center bg-[#00a884] text-white hover:bg-[#008f6f] disabled:opacity-40"
        aria-label="Enviar mensagem" disabled={!podeEscrever || ocupado || !texto.trim()}><Send size={18} /></button>
    </form>
  </>
}
