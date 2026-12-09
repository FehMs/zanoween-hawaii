# Administração

Acesse `/admin` no mesmo domínio do site (localmente, `http://localhost:3001/admin`). A visão geral reúne receita, ingressos vendidos, reservas, vagas disponíveis e os pagamentos confirmados por período. **Lotes e ingressos**, **Pagamentos**, **Financeiro**, **Parceiros**, **Conteúdo do site** e **Galeria de fotos** têm rotas próprias. Links antigos com fragmentos, como `/admin#lotes`, continuam acessíveis.

## Ativação

1. Execute `supabase/migrations/202611160001_admin.sql` no SQL Editor do projeto Supabase, após as três migrações anteriores. Em seguida, execute `supabase/migrations/202611160002_partners.sql`. Se já aplicou a migração do admin, execute somente a nova migração de parceiros. As migrações preservam o estado atual de liberação dos lotes e as compras existentes.
2. Configure `ADMIN_PASSWORD` com uma senha exclusiva de pelo menos 32 caracteres no `.env.local` e nas variáveis de ambiente da Vercel. Não inclua a senha no código ou no Git.
3. Reinicie o servidor local ou publique a nova versão na Vercel. Acesse `/admin` e entre com a senha configurada.

As alterações são salvas no Supabase e aparecem ao recarregar o site, sem novo deploy. `CHECKOUT_ENABLED=true` e as credenciais de pagamento/e-mail continuam necessários para vender: o painel mostra um aviso se essa configuração estiver incompleta. Cada lote liberado pode ser comprado pelo seu próprio cartão no site.

O estoque inclui pedidos pagos e pendentes. A quantidade total não pode ficar abaixo desse número; alterar um preço não muda pedidos já criados. Pedidos pendentes são reconciliados pelo fluxo de pagamentos existente. Esgotamento é validado atomicamente no banco ao comprar.

O editor altera o conteúdo textual da página; imagens, layout e o modelo de e-mail permanecem em código. Ao mudar data/local do evento, atualize também `server/purchase-email.cjs` para que os e-mails acompanhem a página.

## Parceiros

Em **Parceiros**, cadastre o nome do divulgador e um código único de 3 a 32 letras, números, hífen ou sublinhado (ex.: `MARIA10`). O comprador pode informar esse código no campo opcional antes de gerar o Pix. Letras minúsculas são normalizadas para maiúsculas. Códigos inexistentes ou pausados impedem criar o Pix até a correção ou remoção do código.

O código identifica a indicação e mantém o preço do ingresso. O painel exibe pedidos pagos, pendentes e receita confirmada por parceiro; testes, cancelamentos, expirações e estornos não entram na receita. É possível editar o nome e pausar/reativar o código. O código de uma compra já criada permanece vinculado ao pedido mesmo após a pausa do parceiro; repetir a mesma compra não troca a indicação. Pedidos anteriores continuam sem parceiro.

## Dashboard financeiro e gastos

Após as migrações anteriores, execute `supabase/migrations/202611190001_finance.sql` no SQL Editor do Supabase e publique os arquivos atualizados. A migração adiciona a tabela de gastos e a função de resumo financeiro, preservando as compras e os lotes. Sem ela, o financeiro mostra uma mensagem de configuração; as outras seções continuam disponíveis.

Em `/admin/financeiro`, clique em **Abrir dashboard financeiro** para consultar receita confirmada, gastos cadastrados, lucro ou prejuízo parcial, margem e um gráfico de comparação entre receita e gastos. Os dados financeiros são carregados ao abrir o dashboard. Use **Ocultar dashboard financeiro** para recolher os valores. Recarregar a página ou sair da conta também oculta o dashboard. A receita soma o preço original dos pedidos pagos reais. No filtro de 7, 30 ou 90 dias, a receita segue a data de confirmação e os gastos seguem a data cadastrada, no horário de Brasília. O resultado subtrai os gastos da receita do período, e a margem divide o resultado pela receita. Cadastre as taxas do provedor na categoria **Taxas**.

Cadastre descrição, categoria, data e valor em reais, sem separador de milhar (ex.: `150,50`). É possível editar e excluir um gasto. Os valores são armazenados e somados em centavos, e repetir um envio com o mesmo identificador atualiza o gasto sem duplicá-lo. A lista exibe 50 gastos por página, dos mais recentes para os mais antigos. Os totais incluem todas as páginas do período selecionado. Salvar e excluir recalculam o dashboard. Use **Atualizar financeiro** para buscar novos pagamentos e alterações de outros administradores. O acesso aos dados e às operações exige a sessão de administrador.

## Pagamentos

Em `/admin/pagamentos`, filtre os pedidos por status e lote ou busque pelo nome ou e-mail do comprador. Use **Registros** para consultar também os testes. Abra **Detalhes** para ver o contato do participante e o horário de confirmação.

Para habilitar **Adicionar participante**, aplique `supabase/migrations/202612080001_manual_participants.sql` após as migrações anteriores e publique o código atualizado. Informe o nome completo, o lote e a categoria. O formulário também aceita e-mail, telefone, valor, código de parceiro e ciência sobre o RG. Escolha **Pago** para registrar um pagamento recebido fora do checkout ou **Não pago** para deixar a reserva pendente. Use **Detalhes → Editar participante** para corrigir os dados ou confirmar o pagamento antes de registrar a entrada na portaria.

Cadastros reais reservam vagas no lote. Os pagos entram na receita, nas indicações do parceiro quando informado e na lista da portaria. **Marcar como teste** mantém o cadastro visível no filtro de testes e fora do estoque, da receita e da portaria. O cadastro manual registra o pagamento informado pela equipe e dispensa geração de Pix e e-mail automático.

Após aplicar `supabase/migrations/202612090001_manual_participant_refunds.sql`, selecione **Estornado** no campo **Pagamento** para registrar um estorno já realizado. O cadastro continua na lista de pagamentos e pode ser localizado pelo filtro **Estornado**. Seu valor sai da receita do Dashboard e do Financeiro, e a vaga volta a ficar disponível. O reembolso é feito pelo meio usado para receber o pagamento.

Para um Pix confirmado pelo checkout, faça o estorno pelo Mercado Pago e use **Detalhes → Registrar estorno**. O painel consulta o Mercado Pago e atualiza o pedido quando o estorno estiver confirmado.

## Fotos e vídeos nos stories

Em `/admin/fotos`, selecione várias fotos e vídeos juntos, sem preencher título ou legenda. O navegador otimiza fotos JPG, PNG ou WebP de até 20 MB para até 2 MB e 2000 px na maior dimensão. Vídeos MP4, WebM ou MOV precisam ser reproduzíveis pelo navegador e ter até 60 segundos e 20 MB cada. O álbum aceita até 60 stories, com prévia ampliada, edição, ordenação, publicação e remoção. Remover um story exclui seu registro do álbum e preserva o arquivo no Storage. Registros horizontais sempre aparecem inteiros, independentemente do enquadramento escolhido.

A seção pública em `/#galeria` tem setas, miniaturas, navegação por teclado e gesto lateral no celular. A reprodução ocorre no próprio story; não há visualização ampliada. A reprodução automática é opcional e pausa quando a galeria sai da tela ou a aba fica oculta. Sem fotos, a seção exibe uma capa ilustrada e mantém o acesso ao aftermovie.

As imagens usam o bucket público `event-gallery` no Supabase Storage, criado automaticamente pelo servidor no primeiro upload (ou na preparação inicial). Os dados do álbum ficam em `site_settings.content.gallery`, sem migração adicional. Somente o admin pode enviar ou editar. A API pública lista apenas as fotos publicadas; ocultar retira a foto da galeria, mas não revoga seu endereço público no Storage. O envio usa os limites documentados no [Supabase Storage](https://supabase.com/docs/guides/storage/buckets/creating-buckets).

As gravações de conteúdo e galeria usam a revisão `_revision` para preservar alterações simultâneas. Salvar os textos não apaga as fotos. Uma falha ao salvar uma foto tenta remover apenas o arquivo recém-enviado. Vídeos vão diretamente ao Storage por URL assinada, sem passar pelo limite de corpo da função na Vercel. O servidor confere tamanho e tipo do objeto antes da publicação; a duração é lida pelo navegador e validada na preparação. A confirmação do vídeo é idempotente, permitindo repetir uma confirmação sem duplicar o story. Após uma falha parcial, os arquivos pendentes continuam selecionados para nova tentativa. O bucket existente é atualizado automaticamente para aceitar vídeos no primeiro envio; não é necessária migração de banco.

## Acesso

A senha é verificada no servidor; a sessão assinada dura oito horas e usa cookie HttpOnly, SameSite=Strict e Secure em produção. Sair remove o cookie deste navegador. Trocar `ADMIN_PASSWORD` e republicar invalida as sessões anteriores. O login limita cinco falhas por origem em cada instância do servidor durante quinze minutos; em produção com múltiplas instâncias, use também o rate limit/WAF da hospedagem para um limite global.

O navegador nunca recebe chaves de serviço do Supabase. Visitantes e usuários autenticados do Supabase não têm acesso direto às tabelas e funções administrativas. Os resumos excluem pedidos de teste e não expõem dados pessoais dos compradores.
