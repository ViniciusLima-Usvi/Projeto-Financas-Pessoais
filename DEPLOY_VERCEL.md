# Publicar na Vercel com Turso

O projeto usa o arquivo `nexo.sqlite3` localmente. Quando as variáveis abaixo existem, `server.py` troca automaticamente para o banco Turso remoto:

- `TURSO_DATABASE_URL`: URL do banco, como `libsql://meu-banco-nome.turso.io`.
- `TURSO_AUTH_TOKEN`: token de acesso do banco.
- `NEXO_ADMIN_SETUP_TOKEN`: token forte para criar o primeiro administrador.
- `NEXO_SECURE_COOKIE`: defina como `1` na Vercel, pois o site usa HTTPS.

## Configuração

1. Crie um banco Turso e gere um token de acesso.
2. Na Vercel, abra **Project Settings > Environment Variables**.
3. Cadastre as quatro variáveis para `Production` (e também `Preview`, se desejar).
4. Faça um novo deploy.

As tabelas são criadas automaticamente no primeiro acesso. O token Turso deve ficar somente nas variáveis de ambiente; não o coloque no `app.js` nem no Git.

O arquivo local `nexo.sqlite3` não é sincronizado automaticamente com o Turso. Se já houver dados importantes nele, faça uma migração antes de usar o ambiente de produção.

## Migrar os dados locais

Faça a migração uma única vez, de preferência para um banco Turso recém-criado:

```powershell
python -m pip install -r requirements.txt
$env:TURSO_DATABASE_URL = "libsql://seu-banco.turso.io"
$env:TURSO_AUTH_TOKEN = "seu-token-do-turso"
python .\migrate_to_turso.py
```

O script [migrate_to_turso.py](./migrate_to_turso.py) copia as tabelas e os registros de `nexo.sqlite3`. Ele não envia o arquivo SQLite para a Vercel e não expõe o token no código. Faça um backup do arquivo local antes da migração.
