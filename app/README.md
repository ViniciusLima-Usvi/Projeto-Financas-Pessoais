# Organização do JavaScript

O navegador continua carregando o bundle `/app.js`. Para facilitar a manutenção, o código-fonte foi separado por responsabilidade nesta pasta:

- `01-core-auth.js`: estado global, API, autenticação e utilitários básicos.
- `02-finance.js`: cálculos financeiros, transações e faturas.
- `03-dashboard.js`: dashboard, notificações, usuários e renderizações principais.
- `04-cards.js`: cartões de crédito e pagamentos de faturas.
- `05-dialogs-planning.js`: modais, contas, planejamento, perfil e administração.
- `06-import.js`: importação e pré-visualização de arquivos.
- `07-events.js`: listeners da interface e inicialização da aplicação.

As partes usam o mesmo escopo compartilhado e são montadas na ordem acima. Depois de editar uma parte, gere novamente o bundle com:

```bash
node scripts/build-app.js build
```
