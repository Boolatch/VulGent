"""Extract transaction rows from text-based bank statements."""
import base64
import binascii
import csv
from io import BytesIO, StringIO
from pathlib import Path
from zipfile import BadZipFile
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
import re

import pymupdf
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException


DATE = r"(?:\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}(?:/\d{2,4})?|[A-Za-z]{3,9}\s+\d{1,2}(?:,?\s+\d{4})?)"
ROW = re.compile(rf"^\s*(?P<date>{DATE})\s+(?P<details>.+)$")
MONEY = re.compile(r"(?<!\S)\(?[-−+]?\$?\d[\d,]*\.\d{2}\)?(?:\s+(?:CR|DR))?(?=\s|$)", re.I)
HEADER = re.compile(r"^\s*(?:transaction\s+)?date\b.*\bamount\b", re.I)
PERIOD = re.compile(r"^.*statement\s+period\s*:.*$", re.I | re.M)


def statement_date(value, year):
    value = " ".join(value.replace(",", "").split())
    for pattern in ("%Y-%m-%d", "%m/%d/%Y", "%m/%d/%y", "%b %d %Y", "%B %d %Y"):
        try:
            return datetime.strptime(value, pattern).date().isoformat()
        except ValueError:
            continue
    if year:
        return statement_date(value + ("/" if "/" in value else " ") + year, None)
    return None


def transactions_from_pdf(encoded):
    """Return parsed rows, or None for an unrecognized PDF layout."""
    try:
        raw = base64.b64decode("".join(encoded.split()), validate=True)
        if not raw.startswith(b"%PDF-"):
            return None
        with pymupdf.open(stream=raw, filetype="pdf") as statement:
            lines = "\n".join(page.get_text(sort=True) for page in statement)
    except (binascii.Error, RuntimeError, ValueError):
        return None

    period = PERIOD.search(lines)
    years = re.findall(r"\b(?:19|20)\d{2}\b", period.group() if period else "")
    year = years[-1] if years else None
    balance_column = None
    rows = []
    for line in lines.splitlines():
        if HEADER.search(line):
            balance_column = bool(re.search(r"\bbalance\b", line, re.I))
            continue
        match = ROW.match(line)
        if balance_column is None or not match:
            continue
        details = match["details"]
        amounts = list(MONEY.finditer(details))
        count = 2 if balance_column else 1
        if len(amounts) < count or details[amounts[-1].end():].strip():
            continue
        date = statement_date(match["date"], year)
        if date is None:
            continue
        raw_amount = amounts[-count].group().upper()
        amount = Decimal(re.sub(r"[^\d.]", "", raw_amount))
        if raw_amount.startswith(("-", "−", "(")) or raw_amount.endswith("DR"):
            amount = -amount
        rows.append({
            "date": date,
            "type": "Withdrawal" if amount < 0 else "Deposit",
            "amount": format(amount, ".2f"),
        })
    return rows if balance_column is not None else None


def transactions_from_attachment(filename, encoded):
    """Read dated transactions from PDF, CSV, or XLSX account uploads."""
    suffix = Path(filename or "").suffix.lower()
    if suffix == ".pdf":
        return transactions_from_pdf(encoded)
    if suffix not in {".csv", ".xlsx"}:
        return None
    try:
        raw = base64.b64decode("".join(encoded.split()), validate=True)
        if suffix == ".csv":
            return table_transactions(csv.reader(StringIO(raw.decode("utf-8-sig"), newline="")))
        workbook = load_workbook(BytesIO(raw), read_only=True, data_only=True)
        try:
            return [
                row for sheet in workbook.worksheets
                for row in table_transactions(sheet.values)
            ]
        finally:
            workbook.close()
    except (ValueError, csv.Error, BadZipFile, InvalidFileException, KeyError, SyntaxError):
        return None


def table_transactions(rows):
    result = []
    columns = None
    for row in rows:
        fields = [re.sub(r"[^a-z0-9]+", "_", str(value).strip().lower()) for value in row]
        date_column = next((i for i, field in enumerate(fields) if field in {"date", "transaction_date"}), None)
        amount_column = next((i for i, field in enumerate(fields) if field == "amount" or field.startswith("amount_")), None)
        if date_column is not None and amount_column is not None:
            type_column = fields.index("type") if "type" in fields else None
            columns = date_column, amount_column, type_column
            continue
        if columns is None:
            continue
        date_column, amount_column, type_column = columns
        if len(row) <= max(date_column, amount_column):
            continue
        value = row[date_column]
        if isinstance(value, datetime):
            value = value.date()
        transaction_date = value.isoformat() if isinstance(value, date) else statement_date(str(value), None)
        try:
            amount = Decimal(str(row[amount_column]).strip().replace(",", "").lstrip("$"))
        except InvalidOperation:
            continue
        if transaction_date and amount.is_finite():
            kind = row[type_column] if type_column is not None and type_column < len(row) else None
            result.append({
                "date": transaction_date,
                "type": str(kind) if kind else "Transaction",
                "amount": format(amount, ".2f"),
            })
    return result
