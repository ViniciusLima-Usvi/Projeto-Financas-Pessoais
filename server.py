import base64
import csv
import hashlib
import hmac
import http.cookies
import io
import json
import logging
import math
import os
import posixpath
import re
import secrets
import smtplib
import sqlite3
import time
import unicodedata
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta
from email.mime.application import MIMEApplication
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

try:
    import turso_serverless
except ImportError:
    turso_serverless = None


ROOT = Path(__file__).resolve().parent


def load_environment_file(path):
    if not path.is_file():
        return
    for line_number, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), start=1):
        entry = line.strip()
        if not entry or entry.startswith("#"):
            continue
        if entry.startswith("export "):
            entry = entry[len("export "):].strip()
        name, separator, value = entry.partition("=")
        name = name.strip()
        if not separator or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name):
            raise ValueError(f"Configuração inválida no arquivo {path.name}, linha {line_number}.")
        if name in os.environ:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        elif value.startswith(("'", '"')):
            raise ValueError(f"Valor entre aspas não fechado no arquivo {path.name}, linha {line_number}.")
        os.environ[name] = value


load_environment_file(ROOT / ".env")
DATABASE_PATH = Path(os.environ.get("NEXO_DB_PATH", ROOT / "nexo.sqlite3"))
TURSO_DATABASE_URL = os.environ.get("TURSO_DATABASE_URL")
TURSO_AUTH_TOKEN = os.environ.get("TURSO_AUTH_TOKEN")
STATIC_ASSETS = {
    "/app.css": (ROOT / "app.css", "text/css; charset=utf-8"),
    "/app.js": (ROOT / "app.js", "text/javascript; charset=utf-8"),
    "/favicon.svg": (ROOT / "favicon.svg", "image/svg+xml"),
    "/og-image.png": (ROOT / "og-image.png", "image/png"),
}
HOST = os.environ.get("NEXO_HOST", "127.0.0.1")
PORT = int(os.environ.get("NEXO_PORT", "8000"))
COOKIE_NAME = "nexo_session"
SESSION_SECONDS = 12 * 60 * 60
CODE_SECONDS = 24 * 60 * 60
MAX_BODY_BYTES = 1024 * 1024
MAX_IMPORT_BYTES = 5 * 1024 * 1024
MAX_IMPORT_ROWS = 5000
MAX_IMPORT_COLUMNS = 100
MAX_IMPORT_SHEETS = 50
MAX_IMPORT_CELL_CHARS = 1000
MAX_IMPORT_TOTAL_CHARS = 5 * 1024 * 1024
PASSWORD_ITERATIONS = 600_000
STATEMENT_EMAIL_COOLDOWN_SECONDS = 60
DEFAULT_CATEGORIES = ["Alimentação", "Moradia", "Transporte", "Lazer", "Saúde", "Salário", "Outros"]
EMAIL_PATTERN = re.compile(r"^[^@\s]{1,128}@[^@\s]{1,190}\.[^@\s]{2,64}$")
LOGIN_FAILURES = {}


class ApiError(Exception):
    def __init__(self, status, message, retry_after=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.retry_after = retry_after


def turso_row_factory(cursor, values):
    """Mantém o acesso row['coluna'] usado pela aplicação no driver remoto."""
    columns = [description[0] for description in cursor.description or ()]
    return dict(zip(columns, values))


def connect_db(autocommit=False):
    if TURSO_DATABASE_URL:
        if turso_serverless is None:
            raise RuntimeError("O pacote turso_serverless não está instalado.")
        if not TURSO_AUTH_TOKEN:
            raise RuntimeError("TURSO_AUTH_TOKEN não foi configurado.")
        isolation_level = None if autocommit else "DEFERRED"
        connection = turso_serverless.connect(
            TURSO_DATABASE_URL,
            auth_token=TURSO_AUTH_TOKEN,
            isolation_level=isolation_level,
        )
        connection.row_factory = turso_row_factory
        return connection
    connection = sqlite3.connect(
        DATABASE_PATH,
        timeout=10,
        isolation_level=None if autocommit else "DEFERRED",
    )
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 10000")
    return connection


def token_hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def password_hash(password, salt=None):
    salt_bytes = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_bytes, PASSWORD_ITERATIONS)
    return (
        base64.urlsafe_b64encode(salt_bytes).decode("ascii"),
        base64.urlsafe_b64encode(digest).decode("ascii"),
    )


def verify_password(password, salt_text, expected_hash):
    try:
        salt = base64.urlsafe_b64decode(salt_text.encode("ascii"))
        actual = password_hash(password, salt)[1]
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(actual, expected_hash)


def empty_finance():
    return {
        "accounts": [],
        "cards": [],
        "cardInvoices": [],
        "transactions": [],
        "budgets": [],
        "goals": [],
        "tagBudgets": [],
        "monthlyExpenseLimit": 0,
        "categories": DEFAULT_CATEGORIES.copy(),
        "tags": [],
        "balance": 0,
        "invested": 0,
        "invoiceBalance": 0,
        "onboardingDismissed": False,
        "sampleProfile": False,
    }


def _column_index(cell_reference):
    match = re.match(r"([A-Z]+)", str(cell_reference or "").upper())
    if not match:
        raise ApiError(400, "A planilha contém uma referência de coluna inválida.")
    index = 0
    for character in match.group(1):
        index = index * 26 + ord(character) - ord("A") + 1
    if index > MAX_IMPORT_COLUMNS:
        raise ApiError(413, "A planilha pode ter no máximo 100 colunas.")
    return index - 1


def _xlsx_date_styles(archive):
    namespace = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    try:
        root = ET.fromstring(archive.read("xl/styles.xml"))
    except KeyError:
        return set()
    custom_formats = {}
    format_list = root.find(namespace + "numFmts")
    if format_list is not None:
        for item in format_list.findall(namespace + "numFmt"):
            custom_formats[int(item.get("numFmtId", "0"))] = item.get("formatCode", "")
    built_in_dates = set(range(14, 18)) | {22} | set(range(27, 37)) | set(range(50, 59))
    styles = set()
    cell_formats = root.find(namespace + "cellXfs")
    if cell_formats is not None:
        for index, item in enumerate(cell_formats.findall(namespace + "xf")):
            format_id = int(item.get("numFmtId", "0"))
            format_code = re.sub(r'"[^"]*"|\\\\.', "", custom_formats.get(format_id, "")).lower()
            if format_id in built_in_dates or re.search(r"y|d", format_code):
                styles.add(index)
    return styles


def _xlsx_cell_value(cell, shared_strings, date_styles, date_epoch):
    namespace = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    cell_type = cell.get("t", "")
    if cell_type == "inlineStr":
        inline = cell.find(namespace + "is")
        return "".join(node.text or "" for node in inline.iter(namespace + "t")) if inline is not None else ""
    value_node = cell.find(namespace + "v")
    if value_node is None or value_node.text is None:
        return ""
    value = value_node.text
    if cell_type == "s":
        try:
            return shared_strings[int(value)]
        except (ValueError, IndexError):
            raise ApiError(400, "A planilha contém um texto compartilhado inválido.")
    if cell_type in ("str", "e"):
        return value
    if cell_type == "b":
        return "TRUE" if value == "1" else "FALSE"
    try:
        number = float(value)
    except ValueError:
        return value
    if not math.isfinite(number):
        raise ApiError(400, "A planilha contém um número inválido.")
    if cell_type == "d":
        return value[:10]
    if cell.get("s") and int(cell.get("s")) in date_styles:
        try:
            return (date_epoch + timedelta(days=number)).date().isoformat()
        except (OverflowError, ValueError):
            raise ApiError(400, "A planilha contém uma data inválida.")
    return int(number) if number.is_integer() else number


def _xlsx_grid(content):
    namespace = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    relationship_namespace = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        entries = archive.infolist()
        if len(entries) > 200 or sum(item.file_size for item in entries) > 25 * 1024 * 1024:
            raise ApiError(413, "A planilha descompactada excede o limite permitido.")
        archive_names = set(archive.namelist())
        if "xl/workbook.xml" not in archive_names:
            raise ApiError(400, "O arquivo não contém uma pasta de trabalho Excel válida.")
        workbook = ET.fromstring(archive.read("xl/workbook.xml"))
        workbook_sheets = workbook.findall(".//" + namespace + "sheet")
        if not workbook_sheets:
            raise ApiError(400, "A pasta de trabalho não contém abas.")
        if len(workbook_sheets) > MAX_IMPORT_SHEETS:
            raise ApiError(413, "A pasta de trabalho pode ter no máximo 50 abas.")
        workbook_properties = workbook.find(namespace + "workbookPr")
        uses_1904_dates = workbook_properties is not None and workbook_properties.get("date1904", "").lower() in ("1", "true")
        date_epoch = datetime(1904, 1, 1) if uses_1904_dates else datetime(1899, 12, 30)
        relationships_by_id = {}
        if "xl/_rels/workbook.xml.rels" in archive_names:
            relationships = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
            for relationship in relationships:
                relationships_by_id[relationship.get("Id")] = relationship.get("Target", "")

        shared_strings = []
        if "xl/sharedStrings.xml" in archive_names:
            strings_root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            shared_strings = [
                "".join(node.text or "" for node in item.iter(namespace + "t"))
                for item in strings_root.findall(namespace + "si")
            ]
        date_styles = _xlsx_date_styles(archive)
        result = []
        total_rows = 0
        total_chars = 0
        for sheet_index, sheet in enumerate(workbook_sheets):
            if sheet.get("state") in ("hidden", "veryHidden"):
                continue
            relationship_id = sheet.get(relationship_namespace + "id")
            target = relationships_by_id.get(relationship_id, "")
            if not target and sheet_index == 0:
                sheet_path = "xl/worksheets/sheet1.xml"
            else:
                sheet_path = target.lstrip("/") if target.startswith("/") else posixpath.normpath(
                    target if target.startswith("xl/") else posixpath.join("xl", target)
                )
            if not sheet_path.startswith("xl/") or sheet_path not in archive_names:
                raise ApiError(400, "Não foi possível localizar uma aba da planilha.")
            worksheet = ET.fromstring(archive.read(sheet_path))
            sheet_data = worksheet.find(namespace + "sheetData")
            if sheet_data is None:
                continue
            sparse_rows = []
            max_column = 0
            for row in sheet_data.findall(namespace + "row"):
                sparse_row = {}
                for cell in row.findall(namespace + "c"):
                    column = _column_index(cell.get("r"))
                    max_column = max(max_column, column + 1)
                    value = _xlsx_cell_value(cell, shared_strings, date_styles, date_epoch)
                    if isinstance(value, str):
                        if len(value) > MAX_IMPORT_CELL_CHARS:
                            raise ApiError(413, "Uma célula da tabela excede o limite de 1.000 caracteres.")
                        total_chars += len(value)
                        if total_chars > MAX_IMPORT_TOTAL_CHARS:
                            raise ApiError(413, "O conteúdo da tabela excede o limite permitido.")
                    sparse_row[column] = value
                sparse_rows.append(sparse_row)
                total_rows += 1
                if total_rows > MAX_IMPORT_ROWS + 100:
                    raise ApiError(413, "A planilha excede o limite de 5.000 linhas.")
            grid = [[row.get(column, "") for column in range(max_column)] for row in sparse_rows]
            result.append({"name": sheet.get("name") or "Aba " + str(sheet_index + 1), "grid": grid})
        if not result:
            raise ApiError(400, "A pasta de trabalho não contém abas visíveis com tabelas.")
        return result


def _csv_grid(content):
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = content.decode("cp1252")
        except UnicodeDecodeError:
            raise ApiError(400, "Não foi possível ler a codificação do arquivo CSV.")
    sample = text[:8192]

    def read_rows(reader):
        rows = []
        for row in reader:
            if len(row) > MAX_IMPORT_COLUMNS:
                raise ApiError(413, "O arquivo pode ter no máximo 100 colunas.")
            rows.append(row)
            if len(rows) > MAX_IMPORT_ROWS + 100:
                raise ApiError(413, "O arquivo excede o limite de 5.000 linhas.")
        return rows

    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=";,\t")
        rows = read_rows(csv.reader(io.StringIO(text), dialect))
    except csv.Error:
        try:
            rows = read_rows(csv.reader(io.StringIO(text), delimiter=";"))
        except csv.Error:
            raise ApiError(400, "O arquivo CSV contém linhas inválidas.")
    return rows


IMPORT_HEADER_ALIASES = {
    "date": ("data", "date", "data do lancamento", "data da transacao", "data movimento", "transaction date"),
    "description": ("descricao", "description", "historico", "detalhe", "memo", "observacao", "motivo", "item"),
    "income": ("receitas", "receita", "credito", "creditos", "entrada", "valor recebido", "valor credito", "income"),
    "expense": ("despesas", "despesa", "debito", "debitos", "saida", "valor gasto", "valor debito", "expense"),
    "counterparty": ("quem", "favorecido", "beneficiario", "destinatario", "pagador", "estabelecimento", "fornecedor", "cliente", "payee"),
    "payment": ("pagamento", "forma de pagamento", "meio de pagamento", "metodo de pagamento", "payment method"),
    "category": ("categoria", "category", "classificacao", "classe"),
}
REQUIRED_IMPORT_HEADERS = ("date", "description", "income", "expense")


def _normalize_import_header(value):
    normalized = unicodedata.normalize("NFD", str(value or "").strip().lower())
    return "".join(character for character in normalized if character.isascii() and character.isalnum())


def _import_header_mapping(headers):
    normalized_headers = [_normalize_import_header(header) for header in headers]
    mapping = {}
    for field, aliases in IMPORT_HEADER_ALIASES.items():
        normalized_aliases = [_normalize_import_header(alias) for alias in aliases]
        index = next((normalized_headers.index(alias) for alias in normalized_aliases if alias in normalized_headers), None)
        if index is None:
            for alias in sorted(normalized_aliases, key=len, reverse=True):
                if len(alias) < 5:
                    continue
                index = next((position for position, header in enumerate(normalized_headers) if alias in header), None)
                if index is not None:
                    break
        mapping[field] = index
    return mapping


def _parse_import_grid(grid):
    candidates = []
    for index, row in enumerate(grid):
        if sum(1 for value in row if str(value).strip()) < 2:
            continue
        headers = [str(value).strip() for value in row]
        while headers and not headers[-1]:
            headers.pop()
        mapping = _import_header_mapping(headers)
        score = sum(value is not None for value in mapping.values())
        if score:
            candidates.append((score, index, headers, mapping))
    if candidates:
        _, header_index, headers, mapping = max(
            candidates,
            key=lambda candidate: (
                sum(candidate[3].get(field) is not None for field in REQUIRED_IMPORT_HEADERS),
                candidate[0],
                -candidate[1],
            ),
        )
    else:
        header_index = next(
            (index for index, row in enumerate(grid) if sum(1 for value in row if str(value).strip()) >= 2),
            None,
        )
        if header_index is None:
            return None
        headers = [str(value).strip() for value in grid[header_index]]
        while headers and not headers[-1]:
            headers.pop()
        mapping = _import_header_mapping(headers)

    if len(headers) < 2:
        return None
    if len(headers) > MAX_IMPORT_COLUMNS:
        raise ApiError(413, "A tabela pode ter no máximo 100 colunas.")
    if any(len(header) > MAX_IMPORT_CELL_CHARS for header in headers):
        raise ApiError(413, "Um cabeçalho excede o limite de 1.000 caracteres.")

    data_rows = []
    total_chars = sum(len(header) for header in headers)
    date_index = mapping.get("date")
    description_index = mapping.get("description")
    for row in grid[header_index + 1:]:
        values = (row + [""] * len(headers))[:len(headers)]
        if not any(str(value).strip() for value in values):
            continue
        if date_index is not None and description_index is not None:
            has_date_or_description = (
                str(values[date_index] or "").strip() or
                str(values[description_index] or "").strip()
            )
            if not has_date_or_description:
                continue
        clean_values = []
        for value in values:
            if isinstance(value, str) and len(value) > MAX_IMPORT_CELL_CHARS:
                raise ApiError(413, "Uma célula da tabela excede o limite de 1.000 caracteres.")
            total_chars += len(str(value))
            clean_values.append(value)
        if total_chars > MAX_IMPORT_TOTAL_CHARS:
            raise ApiError(413, "O conteúdo da tabela excede o limite permitido.")
        data_rows.append(clean_values)
        if len(data_rows) > MAX_IMPORT_ROWS:
            raise ApiError(413, "O arquivo excede o limite de 5.000 linhas de dados.")
    return {"columns": headers, "rows": data_rows, "mapping": mapping}


def parse_import_file(content, filename):
    extension = Path(filename or "").suffix.lower()
    if extension == ".xlsx":
        try:
            grids = _xlsx_grid(content)
        except ApiError:
            raise
        except (zipfile.BadZipFile, ET.ParseError, KeyError, ValueError, OSError):
            raise ApiError(400, "Não foi possível ler o arquivo XLSX. Verifique se ele está íntegro.")
    elif extension == ".csv":
        grids = [{"name": "CSV", "grid": _csv_grid(content)}]
    else:
        raise ApiError(400, "Formato não suportado. Selecione um arquivo .xlsx ou .csv.")

    parsed_sheets = []
    for sheet in grids:
        table = _parse_import_grid(sheet["grid"])
        if table is None:
            continue
        parsed_sheets.append({
            "name": sheet["name"],
            "columns": table["columns"],
            "rows": table["rows"],
            "mapping": table["mapping"],
        })
    if not parsed_sheets:
        raise ApiError(400, "Não encontrei uma tabela com cabeçalhos e pelo menos duas colunas.")
    if not any(sheet["rows"] for sheet in parsed_sheets):
        raise ApiError(400, "A tabela contém cabeçalhos, mas não há linhas de movimentação.")

    reference_mapping = next(
        (
            sheet["mapping"] for sheet in parsed_sheets
            if all(sheet["mapping"].get(field) is not None for field in REQUIRED_IMPORT_HEADERS)
        ),
        None,
    )
    sheets = []
    total_data_rows = 0
    for sheet in parsed_sheets:
        mapping = sheet.pop("mapping")
        sheet["compatible"] = reference_mapping is not None and mapping == reference_mapping
        total_data_rows += len(sheet["rows"])
        if total_data_rows > MAX_IMPORT_ROWS:
            raise ApiError(413, "O arquivo excede o limite de 5.000 linhas de dados.")
        sheets.append(sheet)
    first_sheet = sheets[0]
    return {
        "columns": first_sheet["columns"],
        "rows": first_sheet["rows"],
        "sheets": sheets,
    }


def validate_email(value):
    email = str(value or "").strip().lower()
    if not EMAIL_PATTERN.fullmatch(email):
        raise ApiError(400, "Informe um e-mail válido.")
    return email


def validate_name(value, field="nome"):
    name = str(value or "").strip()
    if not name or len(name) > 60:
        raise ApiError(400, f"Informe um {field} de até 60 caracteres.")
    return name


def validate_password(value):
    if not isinstance(value, str) or len(value) < 12 or len(value) > 256:
        raise ApiError(400, "A senha deve ter entre 12 e 256 caracteres.")
    return value


def user_public(row):
    return {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "role": row["role"],
        "active": bool(row["active"]),
        "mustSetPassword": row["password_hash"] is None,
    }


def init_db():
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    with connect_db() as db:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                role TEXT NOT NULL CHECK (role IN ('admin', 'personal')),
                active INTEGER NOT NULL DEFAULT 1,
                password_salt TEXT,
                password_hash TEXT,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS finance_data (
                user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                payload TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
            CREATE TABLE IF NOT EXISTS one_time_codes (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                purpose TEXT NOT NULL CHECK (purpose IN ('activation', 'recovery')),
                recovery_request_id INTEGER,
                expires_at INTEGER NOT NULL,
                used_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS recovery_requests (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'completed', 'rejected')),
                created_at INTEGER NOT NULL,
                approved_at INTEGER,
                completed_at INTEGER
            );
            CREATE INDEX IF NOT EXISTS recovery_status ON recovery_requests(status, created_at);
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS statement_email_limits (
                user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                sent_at INTEGER NOT NULL
            );
            """
        )
        db.execute("DELETE FROM sessions WHERE expires_at <= ?", (int(time.time()),))
        admin_exists = db.execute("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").fetchone()
        if not admin_exists:
            setup_token = os.environ.get("NEXO_ADMIN_SETUP_TOKEN") or secrets.token_urlsafe(24)
            db.execute(
                "INSERT OR REPLACE INTO settings(key, value) VALUES('admin_setup_hash', ?)",
                (token_hash(setup_token),),
            )
            if not os.environ.get("NEXO_ADMIN_SETUP_TOKEN"):
                print("Token de configuração inicial do administrador: " + setup_token, flush=True)
        else:
            db.execute("DELETE FROM settings WHERE key = 'admin_setup_hash'")


def valid_finance(payload):
    if not isinstance(payload, dict):
        raise ApiError(400, "Dados financeiros inválidos.")
    accounts = payload.get("accounts")
    cards = payload.get("cards", [])
    card_invoices = payload.get("cardInvoices", [])
    transactions = payload.get("transactions")
    budgets = payload.get("budgets", [])
    goals = payload.get("goals", [])
    tag_budgets = payload.get("tagBudgets", [])
    monthly_expense_limit = payload.get("monthlyExpenseLimit", 0)
    categories = payload.get("categories", DEFAULT_CATEGORIES)
    tags = payload.get("tags", [])
    if not all(isinstance(value, list) for value in (accounts, cards, card_invoices, transactions, budgets, goals, tag_budgets, categories, tags)):
        raise ApiError(400, "Contas, cartões, faturas, movimentações, orçamentos, metas, limites por tag, categorias e tags precisam ser listas.")
    if len(accounts) > 500 or len(cards) > 100 or len(card_invoices) > 5000 or len(transactions) > 5000 or len(budgets) > 100 or len(goals) > 100:
        raise ApiError(413, "O perfil excede o limite de registros.")
    if len(tag_budgets) > 200 or len(categories) > 100 or len(tags) > 100:
        raise ApiError(413, "O perfil excede o limite de categorias ou tags.")

    def clean_names(values, max_length, label):
        names = []
        seen = set()
        for value in values:
            if not isinstance(value, str):
                raise ApiError(400, label + " inválida.")
            name = value.strip()
            normalized = name.casefold()
            if not name or len(name) > max_length:
                raise ApiError(400, label + " inválida.")
            if normalized in seen:
                raise ApiError(400, "Não é possível repetir " + label.lower() + ".")
            seen.add(normalized)
            names.append(name)
        return names

    clean_categories = clean_names(categories, 60, "Categoria")
    clean_tags = clean_names(tags, 80, "Tag")
    if not clean_categories:
        raise ApiError(400, "Mantenha pelo menos uma categoria.")

    clean_tag_budgets = []
    tag_budget_keys = set()
    tag_budget_ids = set()
    tags_by_key = {tag.casefold(): tag for tag in clean_tags}
    for item in tag_budgets:
        if not isinstance(item, dict):
            raise ApiError(400, "Limite ou meta por tag inválido.")
        budget_id = str(item.get("id") or secrets.token_hex(8)).strip()
        tag = str(item.get("tag") or "").strip()
        kind = item.get("type")
        monthly_limit = item.get("monthlyLimit")
        if not budget_id or len(budget_id) > 80 or budget_id in tag_budget_ids:
            raise ApiError(400, "Identificador de limite por tag inválido ou duplicado.")
        if kind not in ("expense", "income"):
            raise ApiError(400, "Tipo de limite por tag inválido.")
        if tag.casefold() not in tags_by_key:
            raise ApiError(400, "O limite precisa estar vinculado a uma tag cadastrada.")
        key = (tag.casefold(), kind)
        if key in tag_budget_keys:
            raise ApiError(400, "Já existe um limite ou meta para esta tag e tipo.")
        if not isinstance(monthly_limit, (int, float)) or isinstance(monthly_limit, bool) or not math.isfinite(monthly_limit) or monthly_limit <= 0:
            raise ApiError(400, "O limite ou meta mensal precisa ser maior que zero.")
        tag_budget_ids.add(budget_id)
        tag_budget_keys.add(key)
        clean_tag_budgets.append({
            "id": budget_id,
            "tag": tags_by_key[tag.casefold()],
            "type": kind,
            "monthlyLimit": float(monthly_limit),
        })

    clean_accounts = []
    for account in accounts:
        if not isinstance(account, dict):
            raise ApiError(400, "Conta inválida.")
        name = validate_name(account.get("name"), "nome da conta")
        balance = account.get("balance")
        if not isinstance(balance, (int, float)) or not math.isfinite(balance):
            raise ApiError(400, "Saldo de conta inválido.")
        clean_accounts.append({"name": name, "balance": float(balance)})
    account_names = {account["name"] for account in clean_accounts}

    clean_cards = []
    card_ids = set()
    card_names = set()
    for item in cards:
        if not isinstance(item, dict):
            raise ApiError(400, "Cartão inválido.")
        card_id = str(item.get("id") or secrets.token_hex(8)).strip()
        name = validate_name(item.get("name"), "nome do cartão")
        limit = item.get("limit")
        closing_day = item.get("closingDay")
        due_day = item.get("dueDay")
        mode = item.get("mode")
        if not card_id or len(card_id) > 80 or card_id in card_ids:
            raise ApiError(400, "Identificador de cartão inválido ou duplicado.")
        if name.casefold() in card_names:
            raise ApiError(400, "Já existe um cartão com esse nome.")
        if not isinstance(limit, (int, float)) or not math.isfinite(limit) or limit <= 0:
            raise ApiError(400, "O limite do cartão precisa ser maior que zero.")
        if (not isinstance(closing_day, int) or isinstance(closing_day, bool) or not 1 <= closing_day <= 31 or
                not isinstance(due_day, int) or isinstance(due_day, bool) or not 1 <= due_day <= 31):
            raise ApiError(400, "Os dias de fechamento e vencimento precisam estar entre 1 e 31.")
        if mode not in ("tracked", "manual"):
            raise ApiError(400, "Modo de fatura inválido.")
        card_ids.add(card_id)
        card_names.add(name.casefold())
        clean_cards.append({
            "id": card_id,
            "name": name,
            "limit": float(limit),
            "closingDay": closing_day,
            "dueDay": due_day,
            "mode": mode,
        })

    clean_card_invoices = []
    invoice_keys = set()
    cards_by_id = {card["id"]: card for card in clean_cards}
    for item in card_invoices:
        if not isinstance(item, dict):
            raise ApiError(400, "Fatura manual inválida.")
        invoice_id = str(item.get("id") or secrets.token_hex(8)).strip()
        card_id = str(item.get("cardId") or "").strip()
        month = str(item.get("month") or "").strip()
        amount = item.get("amount")
        if not invoice_id or len(invoice_id) > 80 or card_id not in card_ids:
            raise ApiError(400, "A fatura precisa estar vinculada a um cartão válido.")
        if cards_by_id[card_id]["mode"] != "manual":
            raise ApiError(400, "Faturas informadas manualmente só podem pertencer a cartões no modo manual.")
        if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
            raise ApiError(400, "Mês da fatura inválido.")
        invoice_key = (card_id, month)
        if invoice_key in invoice_keys:
            raise ApiError(400, "Não é possível repetir a fatura do mesmo cartão e mês.")
        if not isinstance(amount, (int, float)) or not math.isfinite(amount) or amount <= 0:
            raise ApiError(400, "O valor da fatura precisa ser maior que zero.")
        invoice_keys.add(invoice_key)
        clean_card_invoices.append({
            "id": invoice_id,
            "cardId": card_id,
            "month": month,
            "amount": float(amount),
        })

    clean_transactions = []
    for item in transactions:
        if not isinstance(item, dict):
            raise ApiError(400, "Movimentação inválida.")
        description = str(item.get("description") or "").strip()
        category = str(item.get("category") or "Outros").strip()
        account = str(item.get("account") or "").strip()
        date = str(item.get("date") or "").strip()
        counterparty = str(item.get("counterparty") or "").strip()
        payment_method = str(item.get("paymentMethod") or "").strip()
        amount = item.get("amount")
        kind = item.get("type")
        card_id = str(item.get("cardId") or "").strip()
        invoice_month = str(item.get("invoiceMonth") or "").strip()
        transaction_tags = item.get("tags", [])
        if not isinstance(transaction_tags, list) or len(transaction_tags) > 20:
            raise ApiError(400, "As tags da movimentação são inválidas.")
        clean_transaction_tags = clean_names(transaction_tags, 80, "Tag da movimentação")
        if (not description or len(description) > 120 or len(category) > 80 or len(account) > 160 or
                len(counterparty) > 120 or len(payment_method) > 80):
            raise ApiError(400, "Os dados da movimentação são inválidos.")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
            raise ApiError(400, "Data inválida.")
        if not isinstance(amount, (int, float)) or not math.isfinite(amount):
            raise ApiError(400, "Valor de movimentação inválido.")
        if kind not in ("expense", "income", "contribution", "withdrawal", "cardPayment"):
            raise ApiError(400, "Tipo de movimentação inválido.")
        if card_id and card_id not in card_ids:
            raise ApiError(400, "A movimentação está vinculada a um cartão inexistente.")
        if card_id and kind not in ("expense", "cardPayment"):
            raise ApiError(400, "Este tipo de movimentação não pode ser vinculado a um cartão.")
        if kind == "expense" and card_id and (
                cards_by_id[card_id]["mode"] != "tracked" or
                amount >= 0 or not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", invoice_month)):
            raise ApiError(400, "Compra no cartão inválida.")
        if kind == "cardPayment" and (
                not card_id or amount >= 0 or not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", invoice_month)):
            raise ApiError(400, "Pagamento de fatura inválido.")
        if kind == "cardPayment" and account not in account_names:
            raise ApiError(400, "O pagamento precisa ser debitado de uma conta cadastrada.")
        if invoice_month and not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", invoice_month):
            raise ApiError(400, "Mês da fatura inválido.")
        clean_transactions.append({
            "id": str(item.get("id") or secrets.token_hex(8)),
            "description": description,
            "category": category,
            "account": account,
            "date": date,
            "amount": float(amount),
            "type": kind,
            "tags": clean_transaction_tags,
            "counterparty": counterparty,
            "paymentMethod": payment_method,
            "cardId": card_id,
            "invoiceMonth": invoice_month,
        })

    invoice_totals = {}
    for invoice in clean_card_invoices:
        invoice_totals[(invoice["cardId"], invoice["month"])] = invoice["amount"]
    payment_totals = {}
    for transaction in clean_transactions:
        if transaction["type"] == "expense" and transaction["cardId"]:
            key = (transaction["cardId"], transaction["invoiceMonth"])
            invoice_totals[key] = invoice_totals.get(key, 0) + abs(transaction["amount"])
        elif transaction["type"] == "cardPayment":
            key = (transaction["cardId"], transaction["invoiceMonth"])
            payment_totals[key] = payment_totals.get(key, 0) + abs(transaction["amount"])
    if any(paid > invoice_totals.get(key, 0) + 0.005 for key, paid in payment_totals.items()):
        raise ApiError(400, "Os pagamentos de fatura não podem exceder o valor registrado.")

    clean_budgets = []
    for budget in budgets:
        if not isinstance(budget, dict):
            raise ApiError(400, "Orçamento inválido.")
        category = str(budget.get("category") or "").strip()
        monthly_limit = budget.get("monthlyLimit")
        budget_id = str(budget.get("id") or secrets.token_hex(8))
        if not category or len(category) > 80 or len(budget_id) > 80:
            raise ApiError(400, "Categoria ou identificador de orçamento inválido.")
        if not isinstance(monthly_limit, (int, float)) or not math.isfinite(monthly_limit) or monthly_limit <= 0:
            raise ApiError(400, "O limite mensal precisa ser maior que zero.")
        clean_budgets.append({
            "id": budget_id,
            "category": category,
            "monthlyLimit": float(monthly_limit),
        })

    clean_goals = []
    for goal in goals:
        if not isinstance(goal, dict):
            raise ApiError(400, "Meta inválida.")
        name = validate_name(goal.get("name"), "nome da meta")
        target_amount = goal.get("targetAmount")
        saved_amount = goal.get("savedAmount")
        deadline = str(goal.get("deadline") or "").strip()
        goal_id = str(goal.get("id") or secrets.token_hex(8))
        if len(goal_id) > 80 or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", deadline):
            raise ApiError(400, "Identificador ou prazo de meta inválido.")
        try:
            time.strptime(deadline, "%Y-%m-%d")
        except ValueError:
            raise ApiError(400, "O prazo da meta precisa ser uma data válida.")
        if not isinstance(target_amount, (int, float)) or not math.isfinite(target_amount) or target_amount <= 0:
            raise ApiError(400, "O valor desejado da meta precisa ser maior que zero.")
        if not isinstance(saved_amount, (int, float)) or not math.isfinite(saved_amount) or saved_amount < 0:
            raise ApiError(400, "O valor já guardado precisa ser zero ou maior.")
        clean_goals.append({
            "id": goal_id,
            "name": name,
            "targetAmount": float(target_amount),
            "savedAmount": float(saved_amount),
            "deadline": deadline,
        })

    clean_totals = {}
    for key in ("balance", "invested", "invoiceBalance"):
        value = payload.get(key, 0)
        if not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ApiError(400, "Resumo financeiro inválido.")
        clean_totals[key] = float(value)
    if (not isinstance(monthly_expense_limit, (int, float)) or isinstance(monthly_expense_limit, bool) or
            not math.isfinite(monthly_expense_limit) or monthly_expense_limit < 0):
        raise ApiError(400, "O limite mensal geral de gastos precisa ser zero ou maior.")

    return {
        "accounts": clean_accounts,
        "cards": clean_cards,
        "cardInvoices": clean_card_invoices,
        "transactions": clean_transactions,
        "budgets": clean_budgets,
        "goals": clean_goals,
        "tagBudgets": clean_tag_budgets,
        "monthlyExpenseLimit": float(monthly_expense_limit),
        "categories": clean_categories,
        "tags": clean_tags,
        **clean_totals,
        "onboardingDismissed": bool(payload.get("onboardingDismissed")),
        "sampleProfile": False,
    }


def statement_pdf(transactions, cards, month, recipient_name, generated_at=None):
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_LEFT, TA_RIGHT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.graphics.shapes import Circle, Drawing, Path, Rect
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    from xml.sax.saxutils import escape

    font_path = Path(__file__).resolve().parent / "reportlab-fonts" / "Vera.ttf"
    if not font_path.is_file():
        import reportlab
        font_path = Path(reportlab.__file__).resolve().parent / "fonts" / "Vera.ttf"
    pdfmetrics.registerFont(TTFont("UsviSans", str(font_path)))
    bold_font_path = font_path.with_name("VeraBd.ttf")
    if bold_font_path.is_file():
        pdfmetrics.registerFont(TTFont("UsviSansBold", str(bold_font_path)))
    else:
        pdfmetrics.registerFont(TTFont("UsviSansBold", str(font_path)))

    cards_by_id = {str(card.get("id") or ""): card.get("name", "") for card in cards}
    month_names = (
        "janeiro", "fevereiro", "março", "abril", "maio", "junho",
        "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
    )
    period = month_names[int(month[5:7]) - 1] + " de " + month[:4] if month else "Todos os meses"
    generated_at = generated_at or datetime.now().strftime("%d/%m/%Y, %H:%M")
    output = io.BytesIO()
    document = SimpleDocTemplate(
        output,
        pagesize=A4,
        rightMargin=14 * mm,
        leftMargin=14 * mm,
        topMargin=14 * mm,
        bottomMargin=14 * mm,
        title=f"Extrato Usvi - {month or 'todos os meses'}",
        author="Usvi",
    )
    styles = getSampleStyleSheet()
    brand_name_style = ParagraphStyle(
        "UsviBrandName",
        parent=styles["Normal"],
        fontName="UsviSansBold",
        fontSize=15,
        leading=18,
        textColor=colors.HexColor("#183E31"),
        alignment=TA_LEFT,
    )
    brand_tag_style = ParagraphStyle(
        "UsviBrandTag",
        parent=styles["Normal"],
        fontName="UsviSans",
        fontSize=8,
        leading=10,
        textColor=colors.HexColor("#738078"),
        alignment=TA_LEFT,
    )
    title_style = ParagraphStyle(
        "UsviTitle",
        parent=styles["Title"],
        fontName="UsviSansBold",
        fontSize=22,
        leading=26,
        textColor=colors.HexColor("#183E31"),
        alignment=TA_LEFT,
    )
    eyebrow_style = ParagraphStyle(
        "UsviEyebrow",
        parent=styles["Normal"],
        fontName="UsviSansBold",
        fontSize=8,
        leading=10,
        textColor=colors.HexColor("#27765E"),
        alignment=TA_LEFT,
    )
    subtitle_style = ParagraphStyle(
        "UsviSubtitle",
        parent=styles["Normal"],
        fontName="UsviSans",
        fontSize=9,
        leading=12,
        textColor=colors.HexColor("#52666F"),
    )
    cell_style = ParagraphStyle(
        "UsviCell",
        parent=styles["Normal"],
        fontName="UsviSans",
        fontSize=7,
        leading=9,
        textColor=colors.HexColor("#173A4A"),
    )
    meta_style = ParagraphStyle(
        "UsviMeta",
        parent=styles["Normal"],
        fontName="UsviSansBold",
        fontSize=9,
        leading=12,
        textColor=colors.HexColor("#273A31"),
        alignment=TA_RIGHT,
    )
    meta_secondary_style = ParagraphStyle(
        "UsviMetaSecondary",
        parent=styles["Normal"],
        fontName="UsviSans",
        fontSize=8,
        leading=10,
        textColor=colors.HexColor("#7B8780"),
        alignment=TA_RIGHT,
    )
    month_style = ParagraphStyle(
        "UsviMonth",
        parent=styles["Normal"],
        fontName="UsviSansBold",
        fontSize=10,
        leading=12,
        textColor=colors.HexColor("#27765E"),
        alignment=TA_LEFT,
    )
    empty_style = ParagraphStyle(
        "UsviEmpty",
        parent=styles["Normal"],
        fontName="UsviSans",
        fontSize=9,
        leading=12,
        textColor=colors.HexColor("#738078"),
        alignment=TA_LEFT,
    )
    positive_style = ParagraphStyle(
        "UsviPositive",
        parent=cell_style,
        textColor=colors.HexColor("#27765E"),
    )
    negative_style = ParagraphStyle(
        "UsviNegative",
        parent=cell_style,
        textColor=colors.HexColor("#B94E42"),
    )
    summary_label_style = ParagraphStyle(
        "UsviSummaryLabel",
        parent=styles["Normal"],
        fontName="UsviSans",
        fontSize=7,
        leading=9,
        textColor=colors.HexColor("#748179"),
    )
    summary_value_style = ParagraphStyle(
        "UsviSummaryValue",
        parent=styles["Normal"],
        fontName="UsviSansBold",
        fontSize=9,
        leading=11,
        textColor=colors.HexColor("#263A31"),
    )
    summary_positive_style = ParagraphStyle(
        "UsviSummaryPositive",
        parent=summary_value_style,
        textColor=colors.HexColor("#27765E"),
    )
    summary_negative_style = ParagraphStyle(
        "UsviSummaryNegative",
        parent=summary_value_style,
        textColor=colors.HexColor("#B94E42"),
    )
    def money(value):
        integer, decimal = f"{abs(value):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".").split(",")
        return ("-" if value < 0 else "") + f"R$ {integer},{decimal}"

    def total_for(kind):
        return sum(abs(float(item.get("amount") or 0)) for item in transactions if item.get("type") == kind)

    income = total_for("income")
    expenses = total_for("expense")
    contributions = total_for("contribution")
    withdrawals = total_for("withdrawal")
    card_payments = total_for("cardPayment")
    result = income - expenses - contributions + withdrawals
    summary = [
        ("Movimentações", str(len(transactions))),
        ("Receitas", money(income)),
        ("Despesas", money(expenses)),
        ("Aportes", money(contributions)),
        ("Retiradas", money(withdrawals)),
        ("Pagamentos de fatura", money(card_payments)),
        ("Resultado do período", money(result)),
    ]
    summary_data = []
    for index in range(0, len(summary), 5):
        row = []
        for label, value in summary[index:index + 5]:
            value_style = (
                summary_positive_style if label == "Receitas"
                else summary_negative_style if label == "Despesas"
                else summary_value_style
            )
            if label == "Resultado do período":
                value_style = (
                    summary_positive_style if result > 0
                    else summary_negative_style if result < 0
                    else summary_value_style
                )
            row.append([
                Paragraph(escape(label), summary_label_style),
                Spacer(1, 2 * mm),
                Paragraph(escape(value), value_style),
            ])
        summary_data.append(row + [[] for _ in range(5 - len(row))])
    summary_table = Table(summary_data, colWidths=[35 * mm] * 5, hAlign="LEFT")
    summary_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#E0E8E3")),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E0E8E3")),
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F7FAF8")),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 8),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))

    ordered_transactions = [
        item for _, item in sorted(
            enumerate(transactions),
            key=lambda pair: (str(pair[1].get("date") or ""), pair[0]),
            reverse=True,
        )
    ]
    groups = {}
    for item in ordered_transactions:
        groups.setdefault(str(item.get("date") or "")[:7], []).append(item)

    def make_table(items):
        table_data = [["Movimentação", "Categoria", "Data", "Conta / destino", "Valor"]]
        for item in items:
            kind = item.get("type")
            card_id = str(item.get("cardId") or "")
            account = cards_by_id.get(card_id, "") if kind in ("expense", "cardPayment") and card_id else item.get("account", "")
            date = str(item.get("date") or "")
            date_parts = date.split("-")
            formatted_date = "/".join(reversed(date_parts)) if len(date_parts) == 3 else date
            amount = float(item.get("amount") or 0)
            details = [
                "Aporte · não é despesa de consumo" if kind == "contribution"
                else "Retirada · transferência da carteira, não é receita" if kind == "withdrawal"
                else "Pagamento de fatura · não é nova despesa de consumo" if kind == "cardPayment"
                else "Compra no cartão · compõe a fatura" if card_id
                else "Entrada" if kind == "income"
                else "Saída",
                f"Quem: {item.get('counterparty')}" if item.get("counterparty") else "",
                f"Pagamento: {item.get('paymentMethod')}" if item.get("paymentMethod") else "",
                "Tags: " + ", ".join(item.get("tags", [])) if item.get("tags") else "",
            ]
            description = (
                escape(str(item.get("description") or "")) +
                "<br/><font size='7' color='#78857D'>" +
                escape(" · ".join(filter(None, details))) + "</font>"
            )
            amount_style = positive_style if amount > 0 else negative_style
            table_data.append([
                Paragraph(description, cell_style),
                Paragraph(escape(str(item.get("category") or "")), cell_style),
                Paragraph(formatted_date, cell_style),
                Paragraph(escape(str(account or "Carteira")), cell_style),
                Paragraph(("+" if amount > 0 else "−") + " " + money(abs(amount)), amount_style),
            ])
        table = Table(
            table_data,
            colWidths=[58 * mm, 29 * mm, 20 * mm, 40 * mm, 35 * mm],
            repeatRows=1,
            hAlign="LEFT",
        )
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#EDF4EF")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.HexColor("#456154")),
            ("FONTNAME", (0, 0), (-1, 0), "UsviSans"),
            ("FONTSIZE", (0, 0), (-1, 0), 7),
            ("LEADING", (0, 0), (-1, 0), 9),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#E6ECE8")),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F7FAF8")]),
            ("LEFTPADDING", (0, 0), (-1, -1), 5),
            ("RIGHTPADDING", (0, 0), (-1, -1), 5),
            ("TOPPADDING", (0, 0), (-1, -1), 6),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ("ALIGN", (-1, 1), (-1, -1), "RIGHT"),
        ]))
        return table

    mark = Drawing(26, 26)
    mark.add(Rect(0, 0, 26, 26, rx=8, ry=8, fillColor=colors.HexColor("#27765E"), strokeColor=None))
    logo_path = Path(
        fillColor=colors.white,
        strokeColor=None,
        isClipPath=False,
    )
    logo_path.moveTo(7.3125, 18.6875)
    logo_path.lineTo(7.3125, 12.59375)
    logo_path.curveTo(7.3125, 8.125, 9.34375, 5.6875, 13, 5.6875)
    logo_path.curveTo(16.65625, 5.6875, 18.6875, 8.125, 18.6875, 12.59375)
    logo_path.lineTo(18.6875, 18.6875)
    logo_path.lineTo(15.4375, 18.6875)
    logo_path.lineTo(15.4375, 12.59375)
    logo_path.curveTo(15.4375, 10.15625, 14.625, 9.0625, 13, 9.0625)
    logo_path.curveTo(11.375, 9.0625, 10.5625, 10.15625, 10.5625, 12.59375)
    logo_path.lineTo(10.5625, 18.6875)
    logo_path.close()
    mark.add(logo_path)
    mark.add(Circle(19.90625, 6.5, 2.03125, fillColor=colors.HexColor("#B9E3CA"), strokeColor=None))
    brand_table = Table(
        [[mark, [Paragraph("Usvi", brand_name_style), Paragraph("Suas Finanças em equilíbrio", brand_tag_style)]]],
        colWidths=[34, 148 * mm],
        hAlign="LEFT",
    )
    brand_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    header_table = Table(
        [[
            [
                Paragraph("EXTRATO FINANCEIRO", eyebrow_style),
                Paragraph("Movimentações", title_style),
                Paragraph(f"Período: {period}", subtitle_style),
            ],
            [
                Paragraph(escape(recipient_name), meta_style),
                Paragraph(f"Gerado em {generated_at}", meta_secondary_style),
            ],
        ]],
        colWidths=[120 * mm, 62 * mm],
        hAlign="LEFT",
    )
    header_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
        ("LINEBELOW", (0, 0), (-1, -1), 2, colors.HexColor("#27765E")),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 12),
    ]))

    story = [
        brand_table,
        Spacer(1, 5 * mm),
        header_table,
        Spacer(1, 4 * mm),
        summary_table,
        Spacer(1, 5 * mm),
    ]
    if not groups:
        story.append(Paragraph("Nenhuma movimentação por aqui. Use “Novo lançamento” para começar.", empty_style))
    for transaction_month, items in groups.items():
        month_label = (
            month_names[int(transaction_month[5:7]) - 1] + " de " + transaction_month[:4]
            if re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", transaction_month)
            else transaction_month
        )
        story.extend([
            Paragraph(escape(month_label), month_style),
            Spacer(1, 2 * mm),
            make_table(items),
            Spacer(1, 5 * mm),
        ])
    document.build(story)
    return output.getvalue()


def reserve_statement_email(db, user_id, now=None):
    now = int(time.time()) if now is None else int(now)
    row = db.execute(
        """
        INSERT INTO statement_email_limits(user_id, sent_at)
        VALUES(?, ?)
        ON CONFLICT(user_id) DO UPDATE SET sent_at = excluded.sent_at
        WHERE statement_email_limits.sent_at <= ?
        RETURNING user_id
        """,
        (user_id, now, now - STATEMENT_EMAIL_COOLDOWN_SECONDS),
    ).fetchone()
    if row:
        return now
    limit = db.execute(
        "SELECT sent_at FROM statement_email_limits WHERE user_id = ?",
        (user_id,),
    ).fetchone()
    sent_at = int(limit[0]) if limit else now - STATEMENT_EMAIL_COOLDOWN_SECONDS
    retry_after = max(1, STATEMENT_EMAIL_COOLDOWN_SECONDS - (now - sent_at))
    raise ApiError(
        429,
        f"Aguarde {retry_after} segundo(s) antes de enviar outro extrato.",
        retry_after,
    )


def release_statement_email(db, user_id, sent_at):
    db.execute(
        "UPDATE statement_email_limits SET sent_at = 0 WHERE user_id = ? AND sent_at = ?",
        (user_id, sent_at),
    )


def send_statement_email(recipient, recipient_name, month, transactions, cards, generated_at=None):
    username = os.environ.get("GMAIL_USER", "").strip()
    app_password = os.environ.get("GMAIL_APP_PASSWORD", "").replace(" ", "")
    if not username or not app_password:
        raise ApiError(503, "O envio por Gmail não está configurado no servidor.")
    try:
        port = int(os.environ.get("GMAIL_SMTP_PORT", "587"))
    except ValueError:
        raise ApiError(503, "A porta SMTP do Gmail é inválida.")
    host = os.environ.get("GMAIL_SMTP_HOST", "smtp.gmail.com").strip() or "smtp.gmail.com"
    period = month or "todos os meses"
    message = MIMEMultipart()
    message["From"] = f"Usvi <{username}>"
    message["To"] = recipient
    message["Subject"] = f"Extrato Usvi - {period}"
    message.attach(MIMEText(
        f"Olá, {recipient_name}.\n\n"
        f"Segue em anexo o extrato financeiro referente a {period}.\n\n"
        "Usvi — suas finanças em equilíbrio.",
        "plain",
        "utf-8",
    ))
    attachment = MIMEApplication(
        statement_pdf(transactions, cards, month, recipient_name, generated_at),
        _subtype="pdf",
    )
    attachment.add_header(
        "Content-Disposition",
        "attachment",
        filename=f"extrato-usvi-{month or 'todos-os-meses'}.pdf",
    )
    message.attach(attachment)
    try:
        with smtplib.SMTP(host, port, timeout=15) as smtp:
            smtp.ehlo()
            smtp.starttls()
            smtp.ehlo()
            smtp.login(username, app_password)
            smtp.sendmail(username, [recipient], message.as_string())
    except (smtplib.SMTPException, OSError):
        logging.exception("Falha ao enviar extrato por Gmail")
        raise ApiError(502, "Não foi possível enviar o extrato por e-mail.")


class UsviHandler(BaseHTTPRequestHandler):
    def _request_path(self):
        parsed = urlsplit(self.path)
        rewritten_route = parse_qs(parsed.query).get("__route", [None])[0]
        if rewritten_route is not None:
            return "/api/" + rewritten_route.lstrip("/")
        return parsed.path

    server_version = "UsviLocal/1.0"

    def log_message(self, fmt, *args):
        logging.info("%s - %s", self.address_string(), fmt % args)

    def _send(self, status, payload, headers=None):
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        if headers:
            for name, value in headers:
                self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def _send_html(self, path):
        content = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
        )
        self.end_headers()
        self.wfile.write(content)

    def _send_static(self, path, content_type):
        if not path.is_file():
            self._send(404, {"error": "Arquivo estático não encontrado."})
            return
        content = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(content)

    def _body(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ApiError(400, "Tamanho de requisição inválido.")
        if size < 0 or size > MAX_BODY_BYTES:
            raise ApiError(413, "Requisição muito grande.")
        raw = self.rfile.read(size)
        try:
            value = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ApiError(400, "JSON inválido.")
        if not isinstance(value, dict):
            raise ApiError(400, "O corpo da requisição precisa ser um objeto JSON.")
        return value

    def _upload_body(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ApiError(400, "Tamanho do arquivo inválido.")
        if size <= 0:
            raise ApiError(400, "O arquivo enviado está vazio.")
        if size > MAX_IMPORT_BYTES:
            raise ApiError(413, "O arquivo deve ter no máximo 5 MB.")
        content = self.rfile.read(size)
        if len(content) != size:
            raise ApiError(400, "O envio do arquivo foi interrompido.")
        return content

    def _check_origin(self):
        origin = self.headers.get("Origin")
        if origin:
            parsed = urlsplit(origin)
            if parsed.netloc.lower() != self.headers.get("Host", "").lower():
                raise ApiError(403, "Origem da requisição não autorizada.")

    def _session_token(self):
        cookie = http.cookies.SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
        except http.cookies.CookieError:
            return None
        morsel = cookie.get(COOKIE_NAME)
        return morsel.value if morsel else None

    def _current_user(self, db):
        token = self._session_token()
        if not token:
            raise ApiError(401, "Faça login para continuar.")
        row = db.execute(
            """
            SELECT users.* FROM sessions
            JOIN users ON users.id = sessions.user_id
            WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND users.active = 1
            """,
            (token_hash(token), int(time.time())),
        ).fetchone()
        if not row:
            raise ApiError(401, "Sua sessão expirou. Entre novamente.")
        return row

    def _require_admin(self, db):
        user = self._current_user(db)
        if user["role"] != "admin":
            raise ApiError(403, "Apenas administradores podem executar esta ação.")
        return user

    def _issue_session(self, db, user_id):
        raw_token = secrets.token_urlsafe(32)
        db.execute(
            "INSERT INTO sessions(token_hash, user_id, expires_at) VALUES(?, ?, ?)",
            (token_hash(raw_token), user_id, int(time.time()) + SESSION_SECONDS),
        )
        cookie = f"{COOKIE_NAME}={raw_token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={SESSION_SECONDS}"
        if os.environ.get("NEXO_SECURE_COOKIE") == "1":
            cookie += "; Secure"
        return [("Set-Cookie", cookie)]

    def _clear_session_cookie(self):
        cookie = f"{COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"
        if os.environ.get("NEXO_SECURE_COOKIE") == "1":
            cookie += "; Secure"
        return [("Set-Cookie", cookie)]

    def _finance(self, db, user_id):
        row = db.execute("SELECT payload FROM finance_data WHERE user_id = ?", (user_id,)).fetchone()
        if not row:
            data = empty_finance()
            db.execute(
                "INSERT INTO finance_data(user_id, payload) VALUES(?, ?)",
                (user_id, json.dumps(data, ensure_ascii=False)),
            )
            return data
        return json.loads(row["payload"])

    def _login_failure_key(self, email):
        return f"{self.client_address[0]}|{email}"

    def _login_rate_limit(self, email):
        now = time.time()
        key = self._login_failure_key(email)
        attempts = [stamp for stamp in LOGIN_FAILURES.get(key, []) if now - stamp < 600]
        if len(attempts) >= 10:
            raise ApiError(429, "Muitas tentativas. Aguarde alguns minutos.")
        LOGIN_FAILURES[key] = attempts

    def _record_login_failure(self, email):
        key = self._login_failure_key(email)
        LOGIN_FAILURES.setdefault(key, []).append(time.time())

    def _respond_error(self, error):
        payload = {"error": error.message}
        headers = None
        if error.retry_after is not None:
            payload["retryAfter"] = error.retry_after
            headers = [("Retry-After", str(error.retry_after))]
        self._send(error.status, payload, headers)

    def do_GET(self):
        path = self._request_path()
        try:
            if path in ("/", "/index.html"):
                self._send_html(ROOT / "index.html")
                return
            asset = STATIC_ASSETS.get(path)
            if asset:
                self._send_static(*asset)
                return
            with connect_db() as db:
                if path == "/api/bootstrap":
                    if self._session_token():
                        try:
                            user = self._current_user(db)
                        except ApiError as error:
                            if error.status != 401:
                                raise
                        else:
                            self._send(200, {
                                "setupRequired": False,
                                "session": {
                                    "user": user_public(user),
                                    "finance": self._finance(db, user["id"]),
                                },
                            })
                            return
                    admin = db.execute("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").fetchone()
                    self._send(200, {"setupRequired": admin is None})
                    return
                if path == "/api/me":
                    user = self._current_user(db)
                    self._send(200, {"user": user_public(user), "finance": self._finance(db, user["id"])})
                    return
                if path == "/api/admin/users":
                    self._require_admin(db)
                    rows = db.execute("SELECT * FROM users ORDER BY created_at, name").fetchall()
                    self._send(200, {"users": [user_public(row) for row in rows]})
                    return
                if path == "/api/admin/recovery-requests":
                    self._require_admin(db)
                    rows = db.execute(
                        """
                        SELECT recovery_requests.id, recovery_requests.status, recovery_requests.created_at,
                               users.id AS user_id, users.name, users.email, users.role
                        FROM recovery_requests JOIN users ON users.id = recovery_requests.user_id
                        WHERE recovery_requests.status = 'pending'
                           OR (
                               recovery_requests.status = 'approved'
                               AND EXISTS (
                                   SELECT 1
                                   FROM one_time_codes
                                   WHERE one_time_codes.recovery_request_id = recovery_requests.id
                                     AND one_time_codes.purpose = 'recovery'
                                     AND one_time_codes.used_at IS NULL
                                     AND one_time_codes.expires_at > ?
                               )
                           )
                        ORDER BY recovery_requests.created_at
                        """
                    , (int(time.time()),)).fetchall()
                    self._send(200, {"requests": [dict(row) for row in rows]})
                    return
            self._send(404, {"error": "Rota não encontrada."})
        except ApiError as error:
            self._respond_error(error)
        except Exception:
            logging.exception("Falha ao processar GET %s", path)
            self._send(500, {"error": "Erro interno do servidor."})

    def do_POST(self):
        path = self._request_path()
        try:
            self._check_origin()
            if path == "/api/me/import/preview":
                query = parse_qs(urlsplit(self.path).query)
                filename = query.get("filename", [""])[0]
                with connect_db() as db:
                    self._current_user(db)
                    content = self._upload_body()
                    self._send(200, parse_import_file(content, filename))
                return
            body = self._body()
            if path == "/api/auth/login":
                with connect_db(autocommit=True) as db:
                    self._login(db, body)
                return
            if path == "/api/me/statement/email":
                with connect_db(autocommit=True) as db:
                    user = self._current_user(db)
                    finance = self._finance(db, user["id"])
                    month = str(body.get("month") or "").strip()
                    if month and not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
                        raise ApiError(400, "Mês do extrato inválido.")
                    sent_at = reserve_statement_email(db, user["id"])
                transactions = [
                    item for item in finance["transactions"]
                    if not month or str(item.get("date") or "").startswith(month)
                ]
                try:
                    send_statement_email(
                        user["email"],
                        user["name"],
                        month,
                        transactions,
                        finance["cards"],
                        str(body.get("generatedAt") or "").strip() or None,
                    )
                except Exception:
                    try:
                        with connect_db(autocommit=True) as db:
                            release_statement_email(db, user["id"], sent_at)
                    except Exception:
                        logging.exception("Falha ao liberar limite de envio de extrato")
                    raise
                self._send(200, {"message": "Extrato enviado por e-mail."})
                return
            with connect_db() as db:
                if path == "/api/setup/admin":
                    self._setup_admin(db, body)
                    return
                if path == "/api/auth/logout":
                    self._logout(db)
                    return
                if path == "/api/me/password":
                    self._change_password(db, body)
                    return
                if path == "/api/auth/activate":
                    self._activate(db, body)
                    return
                if path == "/api/auth/recovery/request":
                    self._request_recovery(db, body)
                    return
                if path == "/api/auth/recovery/reset":
                    self._reset_password(db, body)
                    return
                if path == "/api/admin/users":
                    self._create_user(db, body)
                    return
                match = re.fullmatch(r"/api/admin/users/([A-Za-z0-9_-]+)/restore", path)
                if match:
                    self._restore_user(db, match.group(1))
                    return
                match = re.fullmatch(r"/api/admin/recovery-requests/(\d+)/approve", path)
                if match:
                    self._approve_recovery(db, int(match.group(1)))
                    return
            self._send(404, {"error": "Rota não encontrada."})
        except ApiError as error:
            self._respond_error(error)
        except Exception:
            logging.exception("Falha ao processar POST %s", path)
            self._send(500, {"error": "Erro interno do servidor."})

    def do_PUT(self):
        path = self._request_path()
        try:
            self._check_origin()
            body = self._body()
            if path == "/api/me/finance":
                token = self._session_token()
                if not token:
                    raise ApiError(401, "Faça login para continuar.")
                data = valid_finance(body)
                payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
                with connect_db(autocommit=True) as db:
                    saved = db.execute(
                        """
                        INSERT INTO finance_data(user_id, payload)
                        SELECT sessions.user_id, ?
                        FROM sessions
                        JOIN users ON users.id = sessions.user_id
                        WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND users.active = 1
                        ON CONFLICT(user_id) DO UPDATE SET payload = excluded.payload
                        RETURNING user_id
                        """,
                        (payload, token_hash(token), int(time.time())),
                    ).fetchone()
                    if not saved:
                        raise ApiError(401, "Sua sessão expirou. Entre novamente.")
                    self._send(200, {"ok": True})
                return
            with connect_db() as db:
                match = re.fullmatch(r"/api/admin/users/([A-Za-z0-9_-]+)", path)
                if match:
                    self._update_user(db, match.group(1), body)
                    return
            self._send(404, {"error": "Rota não encontrada."})
        except ApiError as error:
            self._respond_error(error)
        except Exception:
            logging.exception("Falha ao processar PUT %s", path)
            self._send(500, {"error": "Erro interno do servidor."})

    def do_DELETE(self):
        path = self._request_path()
        try:
            self._check_origin()
            with connect_db() as db:
                match = re.fullmatch(r"/api/admin/users/([A-Za-z0-9_-]+)", path)
                if match:
                    self._delete_user(db, match.group(1))
                    return
            self._send(404, {"error": "Rota não encontrada."})
        except ApiError as error:
            self._respond_error(error)
        except Exception:
            logging.exception("Falha ao processar DELETE %s", path)
            self._send(500, {"error": "Erro interno do servidor."})

    def _setup_admin(self, db, body):
        setting = db.execute("SELECT value FROM settings WHERE key = 'admin_setup_hash'").fetchone()
        if not setting or not hmac.compare_digest(setting["value"], token_hash(str(body.get("setupToken") or ""))):
            raise ApiError(403, "Token de configuração inválido ou já utilizado.")
        if db.execute("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").fetchone():
            raise ApiError(409, "O administrador inicial já foi configurado.")
        name = validate_name(body.get("name"))
        email = validate_email(body.get("email"))
        password = validate_password(body.get("password"))
        salt, digest = password_hash(password)
        user_id = secrets.token_urlsafe(18)
        try:
            db.execute(
                "INSERT INTO users(id, name, email, role, active, password_salt, password_hash, created_at) "
                "VALUES(?, ?, ?, 'admin', 1, ?, ?, ?)",
                (user_id, name, email, salt, digest, int(time.time())),
            )
        except sqlite3.IntegrityError:
            raise ApiError(409, "Já existe uma conta com este e-mail.")
        db.execute(
            "INSERT INTO finance_data(user_id, payload) VALUES(?, ?)",
            (user_id, json.dumps(empty_finance(), ensure_ascii=False)),
        )
        db.execute("DELETE FROM settings WHERE key = 'admin_setup_hash'")
        cookie = self._issue_session(db, user_id)
        row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        self._send(201, {"user": user_public(row), "finance": empty_finance()}, cookie)

    def _login(self, db, body):
        email = str(body.get("email") or "").strip().lower()
        self._login_rate_limit(email)
        password = body.get("password")
        row = db.execute(
            """
            SELECT users.*, finance_data.payload AS finance_payload
            FROM users
            LEFT JOIN finance_data ON finance_data.user_id = users.id
            WHERE users.email = ?
            """,
            (email,),
        ).fetchone()
        valid = bool(
            row
            and row["active"]
            and row["password_salt"]
            and row["password_hash"]
            and isinstance(password, str)
            and verify_password(password, row["password_salt"], row["password_hash"])
        )
        if not valid:
            self._record_login_failure(email)
            raise ApiError(401, "E-mail ou senha inválidos.")
        if not row["active"]:
            raise ApiError(403, "Esta conta está desativada.")
        LOGIN_FAILURES.pop(self._login_failure_key(email), None)
        finance_payload = row["finance_payload"]
        finance = json.loads(finance_payload) if finance_payload is not None else empty_finance()
        cookie = self._issue_session(db, row["id"])
        self._send(200, {"user": user_public(row), "finance": finance}, cookie)

    def _logout(self, db):
        token = self._session_token()
        if token:
            db.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash(token),))
        self._send(200, {"ok": True}, self._clear_session_cookie())

    def _change_password(self, db, body):
        user = self._current_user(db)
        current_password = body.get("currentPassword")
        if (not user["password_salt"] or not user["password_hash"] or
                not isinstance(current_password, str) or
                not verify_password(current_password, user["password_salt"], user["password_hash"])):
            raise ApiError(400, "A senha atual está incorreta.")

        new_password = validate_password(body.get("newPassword"))
        if new_password == current_password:
            raise ApiError(400, "A nova senha deve ser diferente da senha atual.")

        salt, digest = password_hash(new_password)
        db.execute(
            "UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?",
            (salt, digest, user["id"]),
        )
        current_token = self._session_token()
        db.execute(
            "DELETE FROM sessions WHERE user_id = ? AND token_hash != ?",
            (user["id"], token_hash(current_token)),
        )
        self._send(200, {"ok": True})

    def _create_one_time_code(self, db, user_id, purpose, request_id=None):
        raw = secrets.token_urlsafe(12)
        db.execute(
            "INSERT INTO one_time_codes(token_hash, user_id, purpose, recovery_request_id, expires_at) "
            "VALUES(?, ?, ?, ?, ?)",
            (token_hash(raw), user_id, purpose, request_id, int(time.time()) + CODE_SECONDS),
        )
        return raw

    def _activate(self, db, body):
        email = validate_email(body.get("email"))
        code = str(body.get("code") or "")
        password = validate_password(body.get("password"))
        row = db.execute("SELECT * FROM users WHERE email = ? AND active = 1", (email,)).fetchone()
        if not row:
            raise ApiError(400, "E-mail ou código inválido/expirado.")
        code_row = db.execute(
            "SELECT * FROM one_time_codes WHERE token_hash = ? AND user_id = ? "
            "AND purpose = 'activation' AND used_at IS NULL AND expires_at > ?",
            (token_hash(code), row["id"], int(time.time())),
        ).fetchone()
        if not code_row:
            raise ApiError(400, "E-mail ou código inválido/expirado.")
        salt, digest = password_hash(password)
        now = int(time.time())
        db.execute(
            "UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?",
            (salt, digest, row["id"]),
        )
        db.execute("UPDATE one_time_codes SET used_at = ? WHERE token_hash = ?", (now, code_row["token_hash"]))
        db.execute("DELETE FROM sessions WHERE user_id = ?", (row["id"],))
        self._send(200, {"ok": True, "message": "Senha criada. Agora entre com seu e-mail e senha."})

    def _request_recovery(self, db, body):
        email = str(body.get("email") or "").strip().lower()
        row = db.execute(
            "SELECT id, role FROM users WHERE email = ? AND active = 1 AND password_hash IS NOT NULL",
            (email,),
        ).fetchone()
        if row:
            active_pending = db.execute(
                "SELECT 1 FROM recovery_requests WHERE user_id = ? AND status = 'pending'",
                (row["id"],),
            ).fetchone()
            if not active_pending:
                db.execute(
                    "INSERT INTO recovery_requests(user_id, status, created_at) VALUES(?, 'pending', ?)",
                    (row["id"], int(time.time())),
                )
        self._send(200, {"message": "Se a conta puder solicitar recuperação, um administrador autorizado receberá o pedido."})

    def _approve_recovery(self, db, request_id):
        admin = self._require_admin(db)
        request = db.execute(
            """
            SELECT recovery_requests.*, users.role AS user_role, users.active AS user_active
            FROM recovery_requests JOIN users ON users.id = recovery_requests.user_id
            WHERE recovery_requests.id = ? AND recovery_requests.status = 'pending'
            """,
            (request_id,),
        ).fetchone()
        if not request:
            raise ApiError(404, "Pedido pendente não encontrado.")
        if not request["user_active"]:
            raise ApiError(400, "A conta está excluída ou desativada.")
        if request["user_role"] == "admin" and request["user_id"] == admin["id"]:
            raise ApiError(403, "Outro administrador precisa aprovar esta recuperação.")
        code = self._create_one_time_code(db, request["user_id"], "recovery", request_id)
        db.execute(
            "UPDATE recovery_requests SET status = 'approved', approved_at = ? WHERE id = ?",
            (int(time.time()), request_id),
        )
        self._send(200, {
            "message": "Recuperação aprovada. Entregue o código ao usuário por um canal confiável.",
            "recoveryCode": code,
        })

    def _reset_password(self, db, body):
        email = validate_email(body.get("email"))
        code = str(body.get("code") or "")
        password = validate_password(body.get("password"))
        user = db.execute(
            "SELECT * FROM users WHERE email = ? AND role IN ('personal', 'admin') AND active = 1",
            (email,),
        ).fetchone()
        code_row = None
        if user:
            code_row = db.execute(
                "SELECT * FROM one_time_codes WHERE token_hash = ? AND user_id = ? "
                "AND purpose = 'recovery' AND used_at IS NULL AND expires_at > ?",
                (token_hash(code), user["id"], int(time.time())),
            ).fetchone()
        if not user or not code_row:
            raise ApiError(400, "E-mail ou código inválido/expirado.")
        salt, digest = password_hash(password)
        now = int(time.time())
        db.execute(
            "UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?",
            (salt, digest, user["id"]),
        )
        db.execute("UPDATE one_time_codes SET used_at = ? WHERE token_hash = ?", (now, code_row["token_hash"]))
        if code_row["recovery_request_id"]:
            db.execute(
                "UPDATE recovery_requests SET status = 'completed', completed_at = ? WHERE id = ?",
                (now, code_row["recovery_request_id"]),
            )
        db.execute("DELETE FROM sessions WHERE user_id = ?", (user["id"],))
        self._send(200, {"ok": True, "message": "Senha redefinida. Entre com sua nova senha."})

    def _create_user(self, db, body):
        admin = self._require_admin(db)
        name = validate_name(body.get("name"))
        email = validate_email(body.get("email"))
        role = body.get("role", "personal")
        if role not in ("admin", "personal"):
            raise ApiError(400, "Tipo de conta inválido.")
        user_id = secrets.token_urlsafe(18)
        try:
            db.execute(
                "INSERT INTO users(id, name, email, role, active, created_at) VALUES(?, ?, ?, ?, 1, ?)",
                (user_id, name, email, role, int(time.time())),
            )
        except sqlite3.IntegrityError:
            raise ApiError(409, "Já existe uma conta com este e-mail.")
        db.execute(
            "INSERT INTO finance_data(user_id, payload) VALUES(?, ?)",
            (user_id, json.dumps(empty_finance(), ensure_ascii=False)),
        )
        setup_code = self._create_one_time_code(db, user_id, "activation")
        self._send(201, {
            "user": user_public(db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()),
            "setupCode": setup_code,
            "message": "Entregue o código ao novo usuário para que ele crie a própria senha.",
        })

    def _update_user(self, db, user_id, body):
        admin = self._require_admin(db)
        row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            raise ApiError(404, "Usuário não encontrado.")
        name = validate_name(body.get("name"))
        email = validate_email(body.get("email"))
        role = body.get("role")
        if role not in ("admin", "personal"):
            raise ApiError(400, "Tipo de conta inválido.")
        if row["role"] == "admin" and not row["active"] and role != "admin":
            raise ApiError(400, "Restaure a conta administradora antes de alterar seu tipo.")
        if row["id"] == admin["id"] and role != "admin":
            raise ApiError(400, "Não é possível remover sua própria função de administrador.")
        if row["role"] == "admin" and role != "admin":
            remaining = db.execute(
                "SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND id != ? AND active = 1",
                (row["id"],),
            ).fetchone()["count"]
            if remaining == 0:
                raise ApiError(400, "Mantenha pelo menos um administrador ativo.")
        try:
            db.execute("UPDATE users SET name = ?, email = ?, role = ? WHERE id = ?", (name, email, role, user_id))
        except sqlite3.IntegrityError:
            raise ApiError(409, "Já existe uma conta com este e-mail.")
        updated = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        self._send(200, {"user": user_public(updated)})

    def _delete_user(self, db, user_id):
        admin = self._require_admin(db)
        row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            raise ApiError(404, "Usuário não encontrado.")
        if row["id"] == admin["id"]:
            raise ApiError(400, "Não é possível excluir sua própria conta de administrador.")
        if row["role"] == "admin":
            if not row["active"]:
                raise ApiError(409, "Esta conta administradora já está excluída.")
            count = db.execute("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND active = 1").fetchone()["count"]
            if count <= 1:
                raise ApiError(400, "Mantenha pelo menos um administrador ativo.")
            now = int(time.time())
            db.execute("UPDATE users SET active = 0 WHERE id = ?", (user_id,))
            db.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            db.execute(
                "UPDATE one_time_codes SET used_at = ? WHERE user_id = ? AND purpose = 'recovery' AND used_at IS NULL",
                (now, user_id),
            )
            db.execute(
                "UPDATE recovery_requests SET status = 'rejected' "
                "WHERE user_id = ? AND status IN ('pending', 'approved')",
                (user_id,),
            )
        else:
            db.execute("DELETE FROM users WHERE id = ?", (user_id,))
        self._send(200, {"ok": True})

    def _restore_user(self, db, user_id):
        self._require_admin(db)
        row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            raise ApiError(404, "Conta administradora não encontrada.")
        if row["role"] != "admin":
            raise ApiError(400, "Somente contas administradoras podem ser restauradas.")
        if row["active"]:
            raise ApiError(409, "Esta conta administradora já está ativa.")
        db.execute("UPDATE users SET active = 1 WHERE id = ?", (user_id,))
        restored = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        self._send(200, {"ok": True, "user": user_public(restored)})


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), UsviHandler)
    server.daemon_threads = True
    storage = "Turso remoto" if TURSO_DATABASE_URL else f"SQLite local ({DATABASE_PATH})"
    print(f"Banco de dados: {storage}", flush=True)
    print(f"Usvi disponível em http://{HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor encerrado.", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
