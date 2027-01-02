# Configuração de acesso e clientes

A aplicação depende de Supabase para autenticação, dados compartilhados e isolamento entre clientes. O HTML estático pode continuar no GitHub Pages; a chave `anon`/`publishable` do navegador é pública por definição. A chave `service_role` nunca deve entrar em arquivos do site.

## 0. Publicar no GitHub Pages

O repositório canônico é [`xpBrum/LMC.github.io`](https://github.com/xpBrum/LMC.github.io); o endereço antigo `xpBrum/LMC` redireciona para ele.

1. Em **Settings → Pages**, selecione **Deploy from a branch**, branch `main` e pasta `/(root)`, depois salve.
2. O site ficará disponível em `https://xpbrum.github.io/LMC.github.io/`. A página inicial encaminha para `LMC.html`.

A identidade visual fica em `identidade.css`; `lmc-marca.svg` contém o desenho extraído do manual fornecido. A fonte DM Sans é carregada do Google Fonts, com Arial como alternativa. Alterações apenas visuais são publicadas pelo GitHub Pages e não exigem mudanças no Supabase.

## 1. Preparar o Supabase

1. Crie um projeto Supabase. SMTP não é necessário para criar acessos de administrador.
2. No SQL Editor, execute [`supabase/schema.sql`](supabase/schema.sql) e depois [`supabase/notifications.sql`](supabase/notifications.sql).
3. Em **Authentication → URL Configuration**, configure o Site URL para `https://xpbrum.github.io/LMC.github.io/LMC.html` e adicione às URLs permitidas:
   - `https://xpbrum.github.io/LMC.github.io/LMC.html`
   - `http://127.0.0.1:8000/LMC.html` (desenvolvimento local)
4. Preencha `supabase-config.js` com a URL do projeto e a chave pública `anon`/`publishable`. Essa chave não é uma senha; o controle de acesso é feito pelas políticas RLS do banco.
5. Publique as alterações na branch `main`; o GitHub Pages serve os arquivos da raiz automaticamente. Nunca inclua senha ou chave `service_role` no repositório.

## 2. Criar a conta superadmin

1. No Supabase, convide/crie o usuário com o e-mail da superadmin solicitada. A própria pessoa deve definir uma senha forte; não existe senha padrão no código.
2. Depois que o usuário aparecer em **Authentication → Users**, execute no SQL Editor, como administrador do projeto:

   ```sql
   update public.profiles p
   set role = 'superadmin', tenant_id = null
   from auth.users u
   where p.id = u.id
     and lower(u.email) = lower('EMAIL_DA_SUPERADMIN')
     and not exists (
       select 1 from public.profiles existing
       where existing.role = 'superadmin'
     )
   returning p.id, p.role;
   ```

   A atualização só promove a conta se ainda não existir uma superadmin. Se nenhuma linha for retornada, confirme que a conta já existe e que não há outra superadmin.

## 3. Publicar a função de acesso

Com o Supabase CLI instalado e autenticado, vincule o projeto e publique a função:

```powershell
supabase login
supabase link --project-ref SEU_PROJECT_REF
supabase functions deploy create-client
```

O Supabase fornece à função `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` no ambiente de execução. Não copie a chave `service_role` para o navegador, para o repositório ou para este arquivo.

Para uma instalação existente, execute novamente `supabase/schema.sql` para adicionar `profiles.home_tenant_id`, `profiles.must_change_password`, `profiles.active` e `tenants.active`, além de atualizar as políticas de acesso. A superadmin não precisa de uma empresa própria; um `home_tenant_id` válido e ativo, se configurado, continua sendo usado como empresa inicial.

Para retirar a exigência anterior de MFA em uma instalação existente, execute `supabase/migrations/20261221203300_remover_mfa.sql` no SQL Editor e publique novamente a função `create-client` antes de publicar o site. Isso mantém o controle de acesso por perfil e as demais políticas do banco.

## 4. Uso

- A superadmin acessa uma empresa ativa e pode trocar entre empresas pelas abas no topo. A troca pede confirmação e aguarda o salvamento pendente. Se não houver empresa ativa, a tela inicial permite criar uma.
- Na tela de login, use o ícone de olho para mostrar ou ocultar a senha.
- Em **Configurações**, as opções ficam separadas em abas; a seleção permanece ao atualizar a tela.
- Em **Configurações → Acesso e senha**, altere a senha e, para a superadmin, gerencie empresas e administradores.
- Para sair, use o ícone ao lado do sino de notificações.
- O banner institucional aparece após o login para todos os perfis e em todas as seções.
- O cadastro com o nome da superadministradora não aparece como empresa. A ocultação não exclui registros ou arquivos existentes no Supabase.
- Se esse cadastro for o espaço principal anterior e não houver outra empresa ativa, a superadmin volta a abri-lo automaticamente, sem incluí-lo nas abas de empresas.
- Se a conta não carregar, use **Sair desta sessão e entrar novamente** para encerrar apenas a sessão do navegador atual e tentar outro acesso.
- Em **Configurações**, a superadmin cria empresas e cria acessos de administrador para uma empresa existente. Ela deve copiar a senha temporária exibida uma única vez e entregá-la por um canal seguro. O administrador troca a senha no primeiro acesso; nenhum e-mail é enviado.
- Em **Configurações → Alterar logo da empresa atual**, a superadmin pode adicionar ou remover a foto circular exibida no topo do espaço da empresa.
- O sino reúne alterações na agenda e na disponibilidade. Clique em uma notificação para marcá-la como lida; a leitura é individual. A superadmin vê todas as empresas e cada administrador vê apenas a sua.
- Para receber notificações push, abra o sino, escolha **Ativar notificações neste dispositivo** e permita as notificações no navegador. Repita em cada celular ou computador. Use **Enviar notificação de teste** para verificar o recebimento; os avisos podem chegar com o aplicativo fechado. Ao sair da conta, as notificações do dispositivo são desativadas.
- O push informa alterações da agenda e da disponibilidade, inclusive as feitas pela própria pessoa, e lembra atendimentos aproximadamente 30 minutos antes, usando o horário de Brasília. Cancelamentos e atendimentos concluídos não geram lembretes. Os avisos não mostram nomes ou dados dos clientes; a entrega depende da conexão, do navegador e do sistema operacional.
- Na **Agenda**, selecione um dia para consultar seus agendamentos e intervalos livres. Em **Disponibilidade semanal**, informe intervalos como `08:30 - 12:00, 13:30 - 18:30`.
- A superadmin inicia na aba **Início**, com a agenda consolidada das empresas ativas, filtro por contratante e visualizações de dia, semana, mês e lista. Use **Atualizar** para buscar alterações de outras empresas. Compromissos de outra empresa são somente para consulta: selecione a empresa nas abas superiores para editá-los. Em cada empresa, **Agenda** oferece as mesmas visualizações apenas para compromissos daquela empresa; atividades da assessoria aparecem para usuários autorizados quando sua agenda estiver habilitada. A disponibilidade e a gestão do atendimento ficam abaixo do calendário quando habilitadas; a agenda operacional completa continua em **Assessoria**.
- Após aplicar, nesta ordem, `supabase/migrations/20261230190000_assessoria.sql`, `supabase/migrations/20261230193000_assessoria_anexos.sql`, `supabase/migrations/20261230200000_assessoria_tempos.sql`, `supabase/migrations/20261230210000_assessoria_viagens_contatos.sql`, `supabase/migrations/20261230213000_assessoria_modulos.sql`, `supabase/migrations/20261230220000_assessoria_rotinas.sql`, `supabase/migrations/20261230223000_assessoria_manual.sql`, `supabase/migrations/20261230230000_assessoria_documentos.sql`, `supabase/migrations/20261230233000_assessoria_lembretes.sql` e `supabase/migrations/20261231000000_assessoria_recorrencia.sql`, publique novamente a função `create-client` antes do site. A superadmin pode abrir **Assessoria → Modalidade e acesso**, escolher a modalidade e autorizar administradores específicos da empresa. Administradores existentes não recebem acesso à assessoria automaticamente. Cadastre o contratante em **Configurações → Nova empresa**; não é necessário criar uma conta de acesso para ele.
- Na produção existente, as migrações da assessoria já constam no histórico remoto. Há arquivos locais mais antigos que não constam nesse histórico; por isso, um `supabase db push` com todos os arquivos pode recusar a operação. Não use `--include-all` nem altere o histórico sem antes analisar o conteúdo e os efeitos dessas migrações antigas. Para futuras atualizações, confira o histórico e o resultado de `--dry-run`, garantindo que a lista contenha apenas as migrações pretendidas.
- A assessoria inclui demandas, histórico, categorias, follow-ups, modelos e cópias individuais de checklists, além de uma agenda operacional em dia, semana, mês e lista e um link para o iCloud. As seções **Viagens**, **Contatos** e **Rotinas administrativas** oferecem cadastros básicos independentes. O **Manual do contratante** permite criar, editar e excluir seções em texto de até 20.000 caracteres, sem formatação ou anexos; não armazene senhas. Nas rotinas, a frequência e a próxima execução são referências atualizadas manualmente: elas não geram atividades nem lembretes automáticos. Viagens em planejamento aparecem na visão geral, mas não são adicionadas automaticamente à agenda nem vinculadas a demandas. Registre o tempo em minutos e informe a data do trabalho; a visão geral soma os lançamentos do mês e o indicador abre a lista detalhada. Tempos anteriores sem data são preservados na demanda, mas não entram nos totais mensais. Na demanda, os anexos são privados e podem ser baixados ou excluídos; aceitam PDF, imagens JPEG/PNG/WebP, texto, CSV, Word e Excel de até 10 MB. O envio ou exclusão registra o histórico separadamente; caso o histórico falhe após o arquivo ser alterado, o sistema avisa para registrar o acontecimento manualmente. Remova os anexos antes de excluir uma demanda pelo banco. A visão geral lista próximas atividades e prazos vinculados às demandas. Ao concluir uma demanda, a data e o horário podem ser informados ou preenchidos automaticamente; ao reabri-la, a conclusão é removida. A agenda lê as datas das demandas e dos follow-ups, permite configurar a grade e arrastar atividades com horário, e sinaliza conflitos entre demandas e follow-ups habilitados. Um follow-up ocupa apenas seu horário informado para a detecção de conflitos; o término de uma demanda não conflita com uma atividade iniciada nesse mesmo horário. A agenda geral da superadmin reúne esses mesmos registros; para editar uma demanda de outra empresa, selecione essa empresa. **Relatórios** apresenta totais mensais e listas de demandas recebidas e concluídas, além de follow-ups e horas quando os respectivos módulos estiverem habilitados. Os totais usam as datas de recebimento, conclusão, próximo follow-up e trabalho; as situações e atrasos são atuais, não um retrato histórico. O relatório considera datas e horários no fuso local do navegador e não oferece exportação.
- Na demanda, use **Criar série recorrente** para repetir uma atividade diariamente, semanalmente ou mensalmente, com data final opcional. A repetição mensal usa o mesmo dia do mês e ignora meses sem esse dia. Na agenda, clique na ocorrência para editar apenas ela ou a série; arrastar altera somente a ocorrência. A série permite consultar, cancelar e restaurar alterações individuais. Se uma alteração da série fizer uma data original deixar de pertencer à regra, a alteração individual fica guardada, mas não é aplicada enquanto a data não voltar a pertencer à série. Excluir a série remove suas alterações individuais e mantém a demanda e sua data original. A visão geral mostra até 62 dias de ocorrências a partir de hoje ou do início futuro da série, além das alterações individuais futuras.
- Demandas e follow-ups com horário geram lembretes push aproximadamente 30 minutos antes, interpretando o horário em `America/Sao_Paulo`. Para recebê-los, ative notificações no dispositivo e mantenha a agenda e o módulo de follow-ups habilitados quando aplicável. A superadmin e administradores autorizados recebem avisos genéricos; atividades canceladas, concluídas, reagendadas ou com acesso revogado deixam de gerar o aviso anterior. A entrega depende do agendador, navegador e conexão e não é garantida.
- Em **Assessoria → Modalidade e acesso**, a superadmin habilita ou desabilita cada módulo. Configurações anteriores sem flags preservam os módulos habilitados; desativá-los não apaga dados. Com a Central de Demandas desativada, a demanda vinculada continua consultável pela agenda e pelos follow-ups, inclusive seus anexos e histórico, mas não pode ser editada, reagendada ou receber anexos e registros manuais. Os demais módulos habilitados continuam funcionando e registram seus próprios acontecimentos no histórico. Para renomear uma categoria utilizada por demandas, a Central deve estar habilitada.
- **Documentos** guarda arquivos privados independentes das demandas no mesmo armazenamento dos anexos, com os mesmos tipos e limite de tamanho. A lista permite enviar, baixar e excluir; links de download expiram em 60 segundos. O módulo não registra histórico próprio nem oferece pastas, edição ou versionamento. O acesso exige a assessoria autorizada e o módulo de documentos habilitado; desativá-lo preserva os arquivos. O processo de exclusão de empresa deve removê-los pelo Storage antes de excluir o contratante.
- As políticas do banco restringem alterações de demandas e categorias e o acesso aos dados de follow-ups, checklists, tempos, viagens, contatos, rotinas e manual conforme suas flags. Demandas e categorias continuam legíveis para usuários autorizados da assessoria, para manter as referências; agenda e link do iCloud são controles de interface. Os módulos de atendimento também são apenas controles de interface: seus dados compartilham `tenant_data`, portanto desativar uma tela não impede um administrador autorizado de consultar ou alterar esse JSON por outros meios. A agenda geral da superadmin continua consultável mesmo com a agenda de atendimento da empresa atual desativada.
- Se a configuração de assessoria não puder ser carregada, a plataforma mostra o erro e mantém o atendimento disponível. Caso ainda não tenha recebido a configuração, não é possível aplicar suas preferências de visibilidade de atendimento até que a carga seja repetida. Se a agenda da assessoria falhar, a agenda geral avisa e continua exibindo os compromissos de atendimento.
- Em **Configurações**, a superadmin também pode desativar ou excluir permanentemente uma empresa e seus administradores. Desativar mantém todos os dados e permite reativar depois. Excluir permanentemente remove os dados da empresa, os arquivos, os perfis e as contas de acesso associadas.
- Se a resposta da criação falhar ou a senha temporária for perdida, verifique a conta em **Authentication → Users** no Supabase antes de tentar novamente. Uma pessoa com acesso ao painel pode definir uma nova senha temporária; o administrador ainda precisará alterá-la ao entrar.
- Clientes são cadastros de pessoas atendidas, não contas de acesso. São compartilhados entre os administradores da mesma empresa e cadastrados na aba **Clientes** ou pelo atalho em **Configurações**.
- Cada administrador acessa apenas os dados e arquivos da própria empresa. As regras RLS e as políticas do Storage aplicam essa separação também no servidor.
- Imagens e documentos são armazenados no bucket privado `tenant-media`, com limite de 10 MB por arquivo.
- Os dados e arquivos que estavam embutidos no HTML foram removidos dessa versão para não ficarem acessíveis no repositório público. A cópia original em Downloads não foi alterada.
- O conteúdo que ainda esteja salvo no IndexedDB de um navegador não é importado nem compartilhado automaticamente. Novas empresas começam sem dados e a migração pode ser planejada separadamente.

Use o site em HTTPS (GitHub Pages) ou em um servidor local. Abrir o HTML diretamente por `file://` não é um modo suportado para autenticação.

## 5. Instalar o aplicativo

O acesso pelo navegador continua disponível. Na tela de login, use **Instalar aplicativo** para abrir a instalação ou consultar as instruções para seu navegador. No Android ou computador, também é possível usar a opção de instalação do navegador; no iPhone/iPad, use **Compartilhar → Adicionar à Tela de Início** no Safari. As opções variam conforme o navegador e só aparecem em HTTPS ou localhost.

O aplicativo precisa de internet para autenticação e para acessar e salvar dados. Sem conexão, uma página informa a indisponibilidade; dados de empresas, clientes e agenda não são armazenados no cache do aplicativo nem podem ser editados offline.

No iPhone ou iPad, o push requer iOS/iPadOS 16.4 ou posterior e o aplicativo adicionado à tela inicial pelo Safari. Em outros dispositivos, use um navegador compatível com Web Push e habilite as notificações no navegador e no sistema operacional.

O envio depende das migrações `supabase/migrations/20261221210000_push.sql` e `supabase/migrations/20261221210100_push_schedule.sql`, da função `push-dispatch`, das chaves VAPID e do segredo de agendamento configurados no Supabase. Nunca coloque a chave privada ou o segredo no repositório. O agendador executa a cada minuto e pode gerar consumo no plano contratado.

## Integração iCloud em desenvolvimento

A sincronização privada ainda não está disponível. No LMC, estão publicados a tela experimental de conexão restrita à superadmin, a função que verifica as agendas da conta e o armazenamento no Supabase Vault. Salvar uma conexão não exibe nem sincroniza eventos. Ainda faltam a sincronização bidirecional efetiva, a interface de eventos e conflitos e a validação com uma conta real; a integração não está concluída.

A migração `20270101000000_icloud_credentials.sql` mantém as credenciais acessíveis apenas a funções de servidor autorizadas e remove o segredo ao desconectar ou excluir a empresa. Ela e a função `icloud-connection` foram publicadas no projeto Supabase do LMC; as demais migrações iCloud continuam experimentais. A função só permite à superadmin ativa gerenciar conexões de empresas ativas e usa uma senha específica de app, que não deve ser enviada pelo chat nem salva no navegador. Em outras implantações, confirme a disponibilidade do Vault e confira o histórico e o dry-run das migrações. Para testar o armazenamento sem acesso ao projeto Supabase, instale `@electric-sql/pglite` fora do repositório, inclua seu diretório `node_modules` em `NODE_PATH` e execute `node --test tests\icloud-credentials.test.cjs`; o teste simula o Vault e não verifica sua criptografia.

A migração de identificadores de eventos também está em desenvolvimento e não deve ser aplicada isoladamente. Quando utilizada, ela acrescenta IDs aos registros antigos em uma transação e incrementa a versão dos dados; uma edição aberta com a versão anterior precisará ser recarregada e a atualização pode gerar uma notificação de agenda. O leitor iCalendar experimental não altera eventos e sinaliza recorrências e formatos que ainda não suporta. Seus testes usam `ical.js@2.2.1` instalado fora do repositório; nenhum processamento de eventos foi ativado na aplicação.

O executor experimental sincroniza somente eventos já vinculados, usando versões e ETags, e registra conflitos sem propagar exclusões. Os vínculos são isolados por empresa e agenda e permanecem guardados ao desconectar; conflitos impedem alterações automáticas até uma futura resolução explícita. O bloqueio por empresa não expira automaticamente: em caso de falha ou interrupção, ele deve ser investigado e só liberado por um operador depois de confirmar que não há operação anterior em andamento. Essas funções, as respectivas migrações e a interface de resolução ainda não estão integradas nem publicadas.

A leitura CalDAV experimental rejeita respostas parciais, identificadores duplicados e agendas inexistentes, em vez de considerá-las agendas vazias. O teste de interoperabilidade usa `tsdav@2.5.3` instalado fora do repositório, com respostas simuladas; uma conta Apple real ainda é necessária para validação posterior.

No executor, eventos que compartilham a versão de `tenant_data` usam o mesmo `versionScope`. Cada adaptador de escrita local deve conferir a versão esperada e alterar apenas o evento selecionado; após uma gravação confirmada, o executor usa a nova versão para as próximas alterações desse mesmo conjunto.
