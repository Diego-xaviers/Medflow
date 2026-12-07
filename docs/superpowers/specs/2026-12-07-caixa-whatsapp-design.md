# Caixa de conversas com cara de WhatsApp

**Por quê:** a equipe quer atender pelo Diop como atende no WhatsApp: ver quem é (foto), se a pessoa está ali (online, digitando, visto por último) e corrigir mensagem errada (apagar).

## Escopo aprovado (2026-12-07), nesta ordem

1. **Foto do contato.** Buscada no provedor quando a conversa aparece, guardada no paciente e renovada a cada 24 h (o link do WhatsApp expira). Aparece na lista e no topo da conversa. Sem foto, foto escondida ou Meta: inicial, como hoje.
2. **Apagar mensagem.** Só mensagem enviada pela clínica (IA ou equipe), até 2 dias após o envio, via "Apagar para todos" (Evolution e Z-API). O balão vira "Mensagem apagada"; o texto original vai só para a auditoria. Mensagem do paciente não se apaga.
3. **Online, digitando, visto por último.** Só Evolution, com a conversa aberta. Antes de construir, testar na instância real o que o WhatsApp entrega; o que faltar não aparece.

## Fora do escopo

Áudio, imagem, confirmação de leitura, não lida, arquivar conversa. Esconder mensagem de paciente (aguardando resposta do dono).

## Abordagens consideradas

- **Buscar a foto no navegador direto do WhatsApp:** descartada, exige token do provedor no cliente.
- **Buscar a foto a cada abertura da lista, sem guardar:** descartada, uma chamada ao provedor por contato a cada 10 s de atualização.
- **Escolhida:** servidor busca, guarda URL e data no paciente, renova quando passar de 24 h, sem travar a resposta da lista.

## Decisões do construtor

- Campos novos em `Paciente` (foto) e `MensagemIA` (apagada em/por), aditivos, `db push` seguro.
- Exclusão sempre com `consultorioId` no `where` e checagem de autor `IA`/`EQUIPE` e prazo no servidor.
- Provedor sem suporte (Meta) devolve erro de negócio legível; o menu não aparece.
