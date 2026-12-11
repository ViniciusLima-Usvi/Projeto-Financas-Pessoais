# Publicar na Vercel com Turso

O projeto usa o arquivo `nexo.sqlite3` localmente. Quando as variáveis abaixo existem, `server.py` troca automaticamente para o banco Turso remoto:

- `TURSO_DATABASE_URL`: URL do banco, como `libsql://meu-banco-nome.turso.io`.
- `TURSO_AUTH_TOKEN`: token de acesso do banco.
- `NEXO_ADMIN_SETUP_TOKEN`: token forte para criar o primeiro administrador.
- `NEXO_SECURE_COOKIE`: defina como `1` na Vercel, pois o site usa HTTPS.
- `GMAIL_USER`: endereço Gmail usado como remetente.
- `GMAIL_APP_PASSWORD`: senha de app criada no Google para esse endereço.
- `GMAIL_SMTP_HOST`: opcional; padrão `smtp.gmail.com`.
- `GMAIL_SMTP_PORT`: opcional; padrão `587`.

## Configuração

1. Crie um banco Turso e gere um token de acesso.
2. Na Vercel, abra **Project Settings > Environment Variables**.
3. Cadastre as variáveis para `Production` (e também `Preview`, se desejar).
4. Faça um novo deploy.

As tabelas são criadas automaticamente no primeiro acesso. O token Turso deve ficar somente nas variáveis de ambiente; não o coloque no `app.js` nem no Git.

Para o envio de extratos, gere uma senha de app na conta Google e cadastre-a em `GMAIL_APP_PASSWORD`. Não use a senha normal da conta nem armazene a senha de app no banco Turso.

## Usar o mesmo banco localmente e na Vercel

Por padrão, o servidor local usa `nexo.sqlite3`, que é independente do banco Turso da Vercel. Para que os lançamentos feitos no site publicado também apareçam ao abrir o app local (e vice-versa), configure o servidor local para conectar diretamente ao mesmo Turso:

1. Copie `.env.example` para `.env` na pasta do projeto.
2. Na Vercel, abra **Project Settings > Environment Variables** e copie os valores de `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN` para o `.env` local.
3. Reinicie o servidor local. O terminal deve indicar **Banco de dados: Turso remoto**.

O `.env` está ignorado pelo Git e não deve ser compartilhado. O app local passa a ler e gravar diretamente no Turso; isso não copia os dados para `nexo.sqlite3` nem mescla automaticamente os dois bancos. Se não configurar o `.env`, o app continuará usando o SQLite local.

## Migrar os dados locais

Use este procedimento somente se precisar copiar dados antigos do SQLite para um banco Turso ainda vazio. Não execute a migração contra o banco Turso já usado pela Vercel: ela pode substituir registros com identificadores iguais.

```powershell
python -m pip install -r requirements.txt
$env:TURSO_DATABASE_URL = "libsql://seu-banco.turso.io"
$env:TURSO_AUTH_TOKEN = "seu-token-do-turso"
python .\migrate_to_turso.py
```

O script [migrate_to_turso.py](./migrate_to_turso.py) copia as tabelas e os registros de `nexo.sqlite3`. Ele não envia o arquivo SQLite para a Vercel e não expõe o token no código. Faça um backup do arquivo local antes da migração.
