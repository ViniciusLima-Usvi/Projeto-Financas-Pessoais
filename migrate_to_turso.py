"""Copia o banco SQLite local para um banco Turso vazio."""

import os
import sqlite3
from pathlib import Path

import turso_serverless


ROOT = Path(__file__).resolve().parent
LOCAL_DATABASE = Path(os.environ.get("NEXO_DB_PATH", ROOT / "nexo.sqlite3"))
REMOTE_URL = os.environ["TURSO_DATABASE_URL"]
REMOTE_TOKEN = os.environ["TURSO_AUTH_TOKEN"]


def quote_identifier(value):
    return '"' + value.replace('"', '""') + '"'


def main():
    if not LOCAL_DATABASE.is_file():
        raise SystemExit(f"Banco local não encontrado: {LOCAL_DATABASE}")

    local = sqlite3.connect(LOCAL_DATABASE)
    remote = turso_serverless.connect(REMOTE_URL, auth_token=REMOTE_TOKEN)
    try:
        objects = local.execute(
            "SELECT type, name, sql FROM sqlite_master "
            "WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' "
            "ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name"
        ).fetchall()
        tables = [item for item in objects if item[0] == "table"]
        indexes = [item for item in objects if item[0] != "table"]

        # Cria primeiro as tabelas, para que as chaves estrangeiras possam ser copiadas.
        for _, _, sql in tables:
            remote.execute(sql)

        priority = {"users": 0, "finance_data": 1, "sessions": 2,
                    "one_time_codes": 3, "recovery_requests": 4, "settings": 5}
        tables.sort(key=lambda item: priority.get(item[1], 100))
        copied = 0
        for _, table_name, _ in tables:
            columns = [row[1] for row in local.execute(
                f"PRAGMA table_info({quote_identifier(table_name)})"
            ).fetchall()]
            rows = local.execute(f"SELECT * FROM {quote_identifier(table_name)}").fetchall()
            if not rows:
                continue
            column_sql = ", ".join(quote_identifier(column) for column in columns)
            placeholders = ", ".join("?" for _ in columns)
            statement = (
                f"INSERT OR REPLACE INTO {quote_identifier(table_name)} "
                f"({column_sql}) VALUES ({placeholders})"
            )
            for row in rows:
                remote.execute(statement, tuple(row))
                copied += 1

        for _, _, sql in indexes:
            remote.execute(sql)
        remote.commit()
        print(f"Migração concluída: {copied} registros copiados para o Turso.")
    finally:
        local.close()
        remote.close()


if __name__ == "__main__":
    main()
