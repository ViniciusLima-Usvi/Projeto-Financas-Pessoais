"""Entrada da aplicação para a Vercel Functions."""

from server import UsviHandler, init_db


# A inicialização é idempotente e garante que um banco Turso recém-criado
# receba as tabelas antes do primeiro acesso à aplicação.
init_db()


class handler(UsviHandler):
    pass
