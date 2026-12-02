'use client'

import { useEffect, useState } from 'react'
import { appUrl } from '@/lib/rotas'
import Link from 'next/link'
import useSWR from 'swr'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Plus, Receipt, Trash2, X, Loader2, Glasses, FileText, Wand2, Link2,
  Printer, MessageCircle, PhoneOff, Pencil,
} from 'lucide-react'
import CampoBusca, { contem } from '@/components/CampoBusca'
import { fetcher, enviar } from '@/lib/fetcher'
import { data } from '@/lib/formato'
import { herdarDoProntuario, resumoRefracao, resumoGrauAtual, textoDaReceita } from '@/lib/prescricao'
import { linkWhatsApp } from '@/lib/whatsapp'

/** "AAAA-MM-DD" no fuso do navegador — `toISOString` daria o dia seguinte depois das 21h. */
const diaLocal = (d: Date) => d.toLocaleDateString('en-CA')

/** Validade padrão: 1 ano a partir da emissão, que é a prática usual. */
function umAnoDepois(dia: string) {
  const [a, m, d] = dia.split('-').map(Number)
  return diaLocal(new Date(a + 1, m - 1, d))
}

const hoje = diaLocal(new Date())

const vazio: any = {
  pacienteId: '', prontuarioId: '', dataEmissao: hoje, validadeAte: umAnoDepois(hoje),
  tipoReceita: 'OPTOMETRICA',
  longeEsfericoOD: '', longeCilindricoOD: '', longeEixoOD: '',
  longeEsfericoOE: '', longeCilindricoOE: '', longeEixoOE: '',
  pertoEsfericoOD: '', pertoCilindricoOD: '', pertoEixoOD: '',
  pertoEsfericoOE: '', pertoCilindricoOE: '', pertoEixoOE: '',
  adicaoOD: '', adicaoOE: '',
  avCorrigidaOD: '', avCorrigidaOE: '', avPertoOD: '', avPertoOE: '',
  dpLongeOD: '', dpLongeOE: '', dpPerto: '', alturaOD: '', alturaOE: '',
  prismaOD: '', baseprismaOD: '', prismaOE: '', baseprismaOE: '',
  tipoLente: 'MONOFOCAL', materialLente: '', tratamentos: '', orientacoesUso: '',
}

const tiposLente = [
  ['MONOFOCAL', 'Monofocal'],
  ['BIFOCAL', 'Bifocal'],
  ['MULTIFOCAL', 'Multifocal'],
  ['OCUPACIONAL', 'Ocupacional'],
  ['CONTATO', 'Lente de contato'],
]

/**
 * Os dois caminhos de entrega da receita ao paciente.
 *
 * WhatsApp manda o texto formatado (o `wa.me` não aceita anexo — PDF exigiria
 * a API oficial do Business). Imprimir abre a via em papel, que o mesmo
 * diálogo do navegador salva em PDF para quem preferir arquivo.
 */
function EntregaDaReceita({ receita, consultorio }: { receita: any; consultorio: any }) {
  const whats = linkWhatsApp(
    receita.paciente?.telefone,
    textoDaReceita({ ...receita, consultorio })
  )

  return (
    <div className="flex items-center gap-1 shrink-0">
      {whats ? (
        <a href={whats} target="_blank" rel="noreferrer"
          title={`Enviar para ${receita.paciente?.telefone}`}
          className="btn-icone !w-8 !h-8 hover:!text-brand-600 hover:!bg-brand-50 dark:hover:!bg-brand-900/30">
          <MessageCircle size={16} strokeWidth={2} />
        </a>
      ) : (
        <span title="Paciente sem telefone cadastrado"
          className="btn-icone !w-8 !h-8 opacity-40 cursor-not-allowed">
          <PhoneOff size={15} strokeWidth={2} />
        </span>
      )}

      <Link href={appUrl(`/receitas/${receita.id}/imprimir`)} target="_blank"
        title="Imprimir ou salvar em PDF"
        className="btn-icone !w-8 !h-8 hover:!text-neutro-700 dark:hover:!text-neutro-200">
        <Printer size={16} strokeWidth={2} />
      </Link>
    </div>
  )
}

/** "OD 20/40 · OE 20/30", ou um traço quando o exame não registrou. */
function referenciaAV(od?: string | null, oe?: string | null) {
  const partes = [od && `OD ${od}`, oe && `OE ${oe}`].filter(Boolean)
  return partes.length ? partes.join(' · ') : 'não registrada'
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <p className="text-[11px] font-semibold tracking-wider text-brand-600 dark:text-brand-400 pt-2">{titulo}</p>
      {children}
    </div>
  )
}

function ParOlhos({ rotulo, campoOD, campoOE, form, setForm, placeholder, herdados = [] }: any) {
  /** Campo que veio do exame ganha borda de marca até alguém mexer nele. */
  const classe = (campo: string) =>
    `campo !mt-0 ${herdados.includes(campo) ? '!border-brand-400 bg-brand-50/40 dark:bg-brand-900/10' : ''}`

  return (
    <div>
      <label className="rotulo">{rotulo}</label>
      <div className="grid grid-cols-2 gap-3 mt-1">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold text-neutro-400 w-6">OD</span>
          <input className={classe(campoOD)} placeholder={placeholder}
            value={form[campoOD]} onChange={(e) => setForm({ ...form, [campoOD]: e.target.value })} />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold text-neutro-400 w-6">OE</span>
          <input className={classe(campoOE)} placeholder={placeholder}
            value={form[campoOE]} onChange={(e) => setForm({ ...form, [campoOE]: e.target.value })} />
        </div>
      </div>
    </div>
  )
}

export default function ReceitasPage() {
  const [modal, setModal] = useState(false)
  const [form, setForm] = useState<any>(vazio)
  /** Id da receita aberta no lápis; nulo quando o formulário é de receita nova. */
  const [editandoId, setEditandoId] = useState<string | null>(null)
  const [emissaoOriginal, setEmissaoOriginal] = useState<string | null>(null)
  const [herdados, setHerdados] = useState<string[]>([])
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const { data: receitas, isLoading, mutate } = useSWR('/api/receitas', fetcher)
  const [busca, setBusca] = useState('')
  const filtradas = receitas?.filter((r: any) =>
    contem(busca, r.paciente?.nome, r.materialLente, data(r.dataEmissao),
      tiposLente.find(([v]) => v === r.tipoLente)?.[1]))
  const { data: pacientes } = useSWR('/api/pacientes', fetcher)
  // Nome, telefone e endereço da clínica entram no texto que vai ao paciente.
  const { data: consultorio } = useSWR('/api/consultorio', fetcher)

  // Puxa os prontuários do paciente escolhido, pra amarrar a receita ao exame
  const { data: prontuarios } = useSWR(
    form.pacienteId ? `/api/prontuarios?pacienteId=${form.pacienteId}` : null,
    fetcher
  )

  const prontuarioAtual = prontuarios?.find((p: any) => p.id === form.prontuarioId)

  // Vindo de "Emitir receita" na tela de Prontuários: já abre o formulário
  // com o paciente e o exame escolhidos.
  useEffect(() => {
    const busca = new URLSearchParams(window.location.search)
    const paciente = busca.get('paciente')
    const prontuario = busca.get('prontuario')
    if (!paciente) return

    setForm({ ...vazio, pacienteId: paciente, prontuarioId: prontuario ?? '' })
    setModal(true)
    window.history.replaceState({}, '', '/receitas')
  }, [])

  /**
   * Traz o grau do exame para a receita. Por padrão só preenche o que está
   * vazio; o botão "Copiar do exame" chama com sobrescrever para quem quiser
   * descartar os ajustes e recomeçar do que foi medido.
   */
  function aplicarProntuario(prontuario: any, sobrescrever = false) {
    if (!prontuario) return
    const { valores, herdados: campos } = herdarDoProntuario(prontuario, form, { sobrescrever })
    if (campos.length === 0) return
    setForm((f: any) => ({ ...f, ...valores }))
    setHerdados((atuais) => Array.from(new Set([...atuais, ...campos])))
  }

  // Assim que o prontuário vinculado é conhecido, o grau encontrado entra
  // como ponto de partida da prescrição. Na edição não: o campo que ficou
  // vazio numa receita já emitida ficou vazio de propósito, e completá-lo
  // sozinho mudaria a prescrição sem ninguém pedir. "Copiar do exame" segue
  // disponível para quem quiser.
  useEffect(() => {
    if (prontuarioAtual && !editandoId) aplicarProntuario(prontuarioAtual)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prontuarioAtual?.id])

  function novaReceita() {
    setEditandoId(null)
    setForm(vazio); setHerdados([]); setErro(null)
    setModal(true)
  }

  /** Abre o formulário com a receita como foi emitida. Nulo vira campo vazio. */
  function editar(r: any) {
    const valores: any = {}
    for (const chave of Object.keys(vazio)) valores[chave] = r[chave] ?? ''
    valores.validadeAte = String(r.validadeAte).slice(0, 10)
    valores.dataEmissao = diaLocal(new Date(r.dataEmissao))
    setEmissaoOriginal(valores.dataEmissao)
    setEditandoId(r.id)
    setForm(valores); setHerdados([]); setErro(null)
    setModal(true)
  }

  async function salvar(e: React.FormEvent) {
    e.preventDefault()
    setSalvando(true)
    setErro(null)
    try {
      const corpo = { ...form, prontuarioId: form.prontuarioId || null }
      // Data intocada na edição não vai: mandar o mesmo dia trocaria a hora
      // original da emissão por meio-dia.
      if (editandoId && form.dataEmissao === emissaoOriginal) delete corpo.dataEmissao
      if (editandoId) await enviar(`/api/receitas/${editandoId}`, 'PUT', corpo)
      else await enviar('/api/receitas', 'POST', corpo)
      setModal(false)
      setEditandoId(null)
      setForm(vazio); setHerdados([])
      mutate()
    } catch (e: any) {
      setErro(e.message)
    } finally {
      setSalvando(false)
    }
  }

  async function excluir(id: string) {
    if (!confirm('Excluir esta receita?')) return
    await enviar(`/api/receitas/${id}`, 'DELETE')
    mutate()
  }

  const campo = (nome: string, rotulo: string, placeholder = '') => (
    <div>
      <label className="rotulo">{rotulo}</label>
      <input className="campo" placeholder={placeholder}
        value={form[nome]} onChange={(e) => setForm({ ...form, [nome]: e.target.value })} />
    </div>
  )

  const vencida = (iso: string) => new Date(iso) < new Date()

  return (
    <div className="p-4 sm:p-7 max-w-[1500px]">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="titulo-pagina">Receitas</h1>
          <p className="subtitulo">Prescrições emitidas</p>
        </div>
        <button onClick={novaReceita}
          className="btn-primario">
          <Plus size={16} /> Nova receita
        </button>
      </div>

      <div className="mb-5">
        <CampoBusca valor={busca} aoMudar={setBusca} placeholder="Buscar por paciente, lente ou data..." />
      </div>

      {isLoading ? (
        <div className="py-16 flex justify-center"><Loader2 className="animate-spin text-neutro-300" /></div>
      ) : (
        <div className="space-y-3">
          {filtradas?.length === 0 && (
            <p className="text-sm text-neutro-400 text-center py-12">
              {busca ? 'Nenhuma receita encontrada.' : 'Nenhuma receita emitida ainda.'}
            </p>
          )}
          {filtradas?.map((r: any) => (
            <div key={r.id} className="cartao px-4 sm:px-5 py-4 flex items-center gap-2 sm:gap-4 hover:border-brand-300 dark:hover:border-brand-700 transition-colors">
              <div className="w-9 h-9 rounded-lg bg-brand-50 dark:bg-brand-700/20 text-brand-600 flex items-center justify-center shrink-0">
                <Receipt size={17} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-medium truncate">{r.paciente.nome}</p>
                <p className="text-xs text-neutro-400">
                  {tiposLente.find(([v]) => v === r.tipoLente)?.[1]}
                  {r.materialLente && ` · ${r.materialLente}`}
                </p>
                {/* No celular a coluna de datas não cabe ao lado dos botões: vem para cá. */}
                <p className={`sm:hidden text-[11px] font-medium ${vencida(r.validadeAte) ? 'text-amber-600' : 'text-neutro-400'}`}>
                  {data(r.dataEmissao)} · {vencida(r.validadeAte) ? 'Vencida' : `válida até ${data(r.validadeAte)}`}
                </p>
              </div>
              <div className="hidden sm:block text-right shrink-0">
                <p className="text-xs text-neutro-400">Emitida {data(r.dataEmissao)}</p>
                <p className={`text-[11px] font-medium ${vencida(r.validadeAte) ? 'text-amber-600' : 'text-neutro-400'}`}>
                  {vencida(r.validadeAte) ? 'Vencida' : `Válida até ${data(r.validadeAte)}`}
                </p>
              </div>
              {/* Entregar a receita ao paciente: pelo WhatsApp na hora, ou
                  impressa/PDF pelo diálogo do navegador. */}
              <EntregaDaReceita receita={r} consultorio={consultorio} />

              <button onClick={() => editar(r)} title="Editar receita"
                className="btn-icone !w-8 !h-8 hover:!text-brand-600 hover:!bg-brand-50 dark:hover:!bg-brand-900/30 shrink-0">
                <Pencil size={15} strokeWidth={2} />
              </button>

              <button onClick={() => excluir(r.id)} title="Excluir receita"
                className="btn-icone !w-8 !h-8 hover:!text-red-500 hover:!bg-red-50 dark:hover:!bg-red-950/40 shrink-0">
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      )}

      <AnimatePresence>
        {modal && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-neutro-900/30 backdrop-blur-sm flex items-start justify-center z-50 px-4 py-8 overflow-y-auto">
            <motion.form onSubmit={salvar}
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="cartao w-full max-w-2xl p-5 sm:p-6 space-y-4 my-auto">

              <div className="flex items-center justify-between sticky top-0 bg-white dark:bg-neutro-900 pb-2">
                <div className="flex items-center gap-2">
                  <Glasses size={18} className="text-brand-500" />
                  <h2 className="text-[16px] font-semibold">{editandoId ? 'Editar receita' : 'Nova receita'}</h2>
                </div>
                <button type="button" onClick={() => setModal(false)} className="text-neutro-400 hover:text-neutro-600"><X size={20} /></button>
              </div>

              {/* Tipo de receita — define o título impresso e o profissional que pode assinar */}
              <div className="grid grid-cols-2 gap-2">
                {([
                  ['OPTOMETRICA', 'Optométrica', 'Emitida por optometrista (CBOO)'],
                  ['OFTALMOLOGICA', 'Oftalmológica', 'Emitida por médico oftalmologista (CRM)'],
                ] as const).map(([valor, rotulo, dica]) => (
                  <button key={valor} type="button"
                    onClick={() => setForm({ ...form, tipoReceita: valor })}
                    title={dica}
                    className={`py-2.5 px-3 rounded-xl border text-[13px] font-medium text-left transition-all duration-150 active:scale-[0.98] ${
                      form.tipoReceita === valor
                        ? 'bg-brand-600 text-white border-brand-600 shadow-suave'
                        : 'border-neutro-200 dark:border-neutro-700 text-neutro-600 dark:text-neutro-400 hover:border-brand-400'
                    }`}>
                    {rotulo}
                    <span className={`block text-[11px] mt-0.5 ${form.tipoReceita === valor ? 'text-white/70' : 'text-neutro-400'}`}>
                      {dica}
                    </span>
                  </button>
                ))}
              </div>

              <div>
                <label className="rotulo">Paciente</label>
                <select className="campo" required value={form.pacienteId}
                  onChange={(e) => { setForm({ ...form, pacienteId: e.target.value, prontuarioId: '' }); setHerdados([]) }}>
                  <option value="">Selecione</option>
                  {pacientes?.map((p: any) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="rotulo">Emitida em</label>
                  <input type="date" className="campo" required max={hoje} value={form.dataEmissao}
                    onChange={(e) => {
                      const dia = e.target.value
                      // Na receita nova, a validade acompanha a emissão.
                      setForm({ ...form, dataEmissao: dia, ...(!editandoId && dia && { validadeAte: umAnoDepois(dia) }) })
                    }} />
                </div>
                <div>
                  <label className="rotulo">Válida até</label>
                  <input type="date" className="campo" required value={form.validadeAte}
                    onChange={(e) => setForm({ ...form, validadeAte: e.target.value })} />
                </div>
              </div>
              {form.dataEmissao && form.dataEmissao < hoje && (
                <p className="text-[11px] text-amber-600 -mt-2">
                  Data retroativa — use para cadastrar receitas emitidas antes de usar o sistema.
                </p>
              )}

              {form.pacienteId && (
                <div>
                  <label className="rotulo flex items-center gap-1.5">
                    <FileText size={13} strokeWidth={2} /> Exame de origem
                  </label>
                  {prontuarios?.length > 0 ? (
                    <select className="campo" value={form.prontuarioId}
                      onChange={(e) => setForm({ ...form, prontuarioId: e.target.value })}>
                      <option value="">Não vincular a nenhum exame</option>
                      {prontuarios.map((p: any) => (
                        <option key={p.id} value={p.id}>
                          Exame de {data(p.dataExame)} — {resumoRefracao(p)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-[12px] text-neutro-400 mt-1.5">
                      Este paciente ainda não tem prontuário. Registre o exame antes
                      para não precisar digitar o grau duas vezes.
                    </p>
                  )}
                </div>
              )}

              {/* O que foi medido no exame, à vista enquanto se prescreve.
                  Prescrever é ajustar este número — não redigitá-lo. */}
              {prontuarioAtual && (
                <div className="rounded-lg border border-brand-200 dark:border-brand-900 bg-brand-50/50 dark:bg-brand-900/10 px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[12px] font-medium text-brand-700 dark:text-brand-400 flex items-center gap-1.5">
                        <Link2 size={12} strokeWidth={2.2} />
                        Vinculada ao exame de {data(prontuarioAtual.dataExame)}
                      </p>
                      <p className="text-[11.5px] text-neutro-500 mt-1">
                        Refração encontrada: {resumoRefracao(prontuarioAtual)}
                      </p>
                      {resumoGrauAtual(prontuarioAtual) && (
                        <p className="text-[11.5px] text-neutro-500 mt-0.5">
                          Óculos atual: {resumoGrauAtual(prontuarioAtual)}
                        </p>
                      )}
                      {prontuarioAtual.diagnostico && (
                        <p className="text-[11.5px] text-neutro-500 mt-0.5 truncate">
                          Diagnóstico: {prontuarioAtual.diagnostico}
                        </p>
                      )}
                    </div>
                    <button type="button" onClick={() => aplicarProntuario(prontuarioAtual, true)}
                      title="Descarta os ajustes e volta ao grau medido no exame"
                      className="btn-suave !py-1.5 !px-2.5 !text-[11.5px] shrink-0">
                      <Wand2 size={13} strokeWidth={2} /> Copiar do exame
                    </button>
                  </div>
                </div>
              )}

              <Secao titulo="GRAU PARA LONGE">
                {herdados.length > 0 && (
                  <p className="text-[11px] text-neutro-400 -mt-1">
                    Os campos destacados vieram do exame. Ajuste à vontade — o
                    prontuário não muda.
                  </p>
                )}
                <ParOlhos rotulo="Esférico" campoOD="longeEsfericoOD" campoOE="longeEsfericoOE"
                  form={form} setForm={setForm} placeholder="-1.75" herdados={herdados} />
                <ParOlhos rotulo="Cilíndrico" campoOD="longeCilindricoOD" campoOE="longeCilindricoOE"
                  form={form} setForm={setForm} placeholder="-0.50" herdados={herdados} />
                <ParOlhos rotulo="Eixo" campoOD="longeEixoOD" campoOE="longeEixoOE"
                  form={form} setForm={setForm} placeholder="180" herdados={herdados} />
              </Secao>

              <Secao titulo="GRAU PARA PERTO">
                <ParOlhos rotulo="Esférico" campoOD="pertoEsfericoOD" campoOE="pertoEsfericoOE"
                  form={form} setForm={setForm} placeholder="+1.25" />
                <ParOlhos rotulo="Cilíndrico" campoOD="pertoCilindricoOD" campoOE="pertoCilindricoOE"
                  form={form} setForm={setForm} placeholder="-0.50" />
                <ParOlhos rotulo="Eixo" campoOD="pertoEixoOD" campoOE="pertoEixoOE"
                  form={form} setForm={setForm} placeholder="180" />
              </Secao>

              <Secao titulo="ADIÇÃO (PRESBIOPIA)">
                <ParOlhos rotulo="Adição" campoOD="adicaoOD" campoOE="adicaoOE"
                  form={form} setForm={setForm} placeholder="+2.00" herdados={herdados} />
              </Secao>

              <Secao titulo="ACUIDADE VISUAL COM A CORREÇÃO PRESCRITA">
                <p className="text-[11px] text-neutro-400 -mt-1">
                  O quanto o paciente passa a enxergar com esta lente. É outra
                  medida da que está no exame — lá ficam a visão sem correção e
                  a com o óculos antigo.
                </p>
                {prontuarioAtual && (
                  <div className="rounded-lg bg-neutro-50 dark:bg-neutro-950/40 border border-neutro-200/70 dark:border-neutro-800 px-3.5 py-2.5">
                    <p className="text-[10.5px] font-medium tracking-wide text-neutro-400 uppercase mb-1.5">
                      No exame de {data(prontuarioAtual.dataExame)}
                    </p>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11.5px] text-neutro-500">
                      <span>Sem correção: {referenciaAV(prontuarioAtual.avSemCorrecaoOD, prontuarioAtual.avSemCorrecaoOE)}</span>
                      <span>Com o óculos atual: {referenciaAV(prontuarioAtual.avComCorrecaoOD, prontuarioAtual.avComCorrecaoOE)}</span>
                    </div>
                  </div>
                )}
                <ParOlhos rotulo="Visão alcançada para longe" campoOD="avCorrigidaOD" campoOE="avCorrigidaOE"
                  form={form} setForm={setForm} placeholder="20/20" />
                <ParOlhos rotulo="Visão alcançada para perto" campoOD="avPertoOD" campoOE="avPertoOE"
                  form={form} setForm={setForm} placeholder="J1" />
              </Secao>

              <Secao titulo="MEDIDAS DE MONTAGEM">
                <ParOlhos rotulo="DP para longe (mm)" campoOD="dpLongeOD" campoOE="dpLongeOE"
                  form={form} setForm={setForm} placeholder="32" />
                <ParOlhos rotulo="Altura (mm)" campoOD="alturaOD" campoOE="alturaOE"
                  form={form} setForm={setForm} placeholder="22" />
                <div className="w-1/2">{campo('dpPerto', 'DP para perto (mm)', '60')}</div>
              </Secao>

              <Secao titulo="PRISMA (SE INDICADO)">
                <ParOlhos rotulo="Prisma" campoOD="prismaOD" campoOE="prismaOE"
                  form={form} setForm={setForm} placeholder="2Δ" />
                <ParOlhos rotulo="Base" campoOD="baseprismaOD" campoOE="baseprismaOE"
                  form={form} setForm={setForm} placeholder="Nasal" />
              </Secao>

              <Secao titulo="INDICAÇÃO DA LENTE">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="rotulo">Tipo de lente</label>
                    <select className="campo" value={form.tipoLente}
                      onChange={(e) => setForm({ ...form, tipoLente: e.target.value })}>
                      {tiposLente.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                  {campo('materialLente', 'Material', 'Policarbonato, resina...')}
                </div>
                {campo('tratamentos', 'Tratamentos', 'Antirreflexo, filtro azul, fotossensível...')}
                {campo('orientacoesUso', 'Orientações de uso', 'Uso contínuo, só para leitura...')}
              </Secao>

              {erro && <p className="text-xs text-red-600">{erro}</p>}

              <div className="flex justify-end gap-3 pt-2 border-t border-neutro-100 dark:border-neutro-800">
                <button type="button" onClick={() => setModal(false)}
                  className="btn text-neutro-500 hover:bg-neutro-100 dark:hover:bg-neutro-800">
                  Cancelar
                </button>
                <button type="submit" disabled={salvando}
                  className="btn-primario">
                  {salvando && <Loader2 size={14} className="animate-spin" />}
                  {editandoId ? 'Salvar alterações' : 'Emitir receita'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
