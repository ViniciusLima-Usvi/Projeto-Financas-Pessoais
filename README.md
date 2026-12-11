# Usvi — aplicação local

## Iniciar

No PowerShell, na pasta do projeto:

```powershell
& "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe" .\server.py
```

Abra `http://127.0.0.1:8000` no navegador. Mantenha a janela do servidor aberta enquanto usar o aplicativo.

## Estrutura dos arquivos

- `index.html`: estrutura e conteúdo das telas.
- `app.css`: estilos e responsividade.
- `app.js`: interações e comunicação com o servidor.
- `server.py`: API e autenticação.

Na primeira inicialização, copie o token exibido no terminal e use-o para configurar a conta administradora. Depois, crie contas pessoais ou administradoras em **Configurações → Usuários e permissões**. Cada pessoa cria a própria senha com o código de ativação entregue pelo administrador.

Em **Orçamento e metas**, use **Por categoria** para cadastrar limites mensais e metas de economia, ou **Por tags** para analisar gastos e receitas por mês. Na visão por tags, compare o fluxo diário com o mês anterior, defina um limite mensal geral de gastos e crie limites de despesas ou metas de receitas por tag. Movimentações com várias tags aparecem em cada tag; o total geral conta cada movimentação uma única vez.

Em **Extrato**, exporte as movimentações filtradas em CSV ou PDF. A opção PDF abre a impressão do navegador; escolha **Salvar como PDF** para baixar o relatório formatado.

Para enviar o extrato por e-mail, use **Enviar por e-mail** em **Extrato**. O servidor envia o período filtrado em um arquivo PDF para o e-mail da conta conectada. Configure `GMAIL_USER` com o endereço Gmail e `GMAIL_APP_PASSWORD` com uma senha de app criada nas configurações de segurança do Google. Use `GMAIL_SMTP_HOST` e `GMAIL_SMTP_PORT` somente se precisar alterar o padrão (`smtp.gmail.com` e `587`). Essas variáveis ficam no `.env` local ou nas Environment Variables da Vercel; nunca coloque a senha de app no `app.js` ou no banco.

Em **Configurações → Importar movimentações**, importe arquivos `.xlsx` ou `.csv` de até 5 MB. Em planilhas com várias abas, escolha uma aba ou importe todas as abas cujas colunas de movimentação sejam compatíveis. Os nomes das colunas são reconhecidos automaticamente quando possível e podem ser associados manualmente na prévia. Escolha a conta de destino e confira os registros antes de confirmar. Valores em **Receitas** e **Despesas** viram movimentações distintas; **Quem** e **Pagamento** ficam nos detalhes e na exportação CSV. Se não houver coluna de categoria, os registros usam **Outros** por padrão.

Em **Configurações → Modo escuro**, alterne entre os temas claro e escuro. A preferência fica salva no navegador utilizado.

## Recuperação de senha

O usuário solicita a recuperação na tela de entrada. Um administrador aprova o pedido em **Configurações → Solicitações de recuperação** e entrega o código temporário por um canal confiável, fora do aplicativo. Para recuperar a senha de uma conta administradora, outro administrador precisa aprovar o pedido. O código expira em 24 horas e só pode ser usado uma vez. O aplicativo não envia e-mails.

Excluir uma conta administradora a desativa sem apagar seus dados financeiros; outro administrador pode restaurá-la em **Usuários e permissões**. Contas pessoais continuam sendo excluídas com seus dados.

## Dados e segurança

Por padrão, os dados locais ficam no arquivo `nexo.sqlite3`, na pasta do projeto. Para que o app local e o publicado na Vercel usem os mesmos dados, configure um `.env` com as credenciais do mesmo banco Turso usado pela Vercel; veja [DEPLOY_VERCEL.md](./DEPLOY_VERCEL.md). Nesse modo, o app local acessa o Turso diretamente e não sincroniza nem mescla o arquivo SQLite. Faça cópias de segurança do banco que estiver usando e mantenha-as em local privado. As senhas são armazenadas com hash; dados financeiros e contas são separados por usuário.

Por padrão, o servidor aceita conexões somente deste computador (`127.0.0.1`). Não o exponha diretamente à internet. Uso público requer hospedagem e configuração de HTTPS, cookies seguros e controles operacionais apropriados.
