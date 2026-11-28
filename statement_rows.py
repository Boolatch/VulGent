"""Extract transaction rows from text-based bank statements."""
import base64
import binascii
from datetime import datetime
from decimal import Decimal
import re

import pymupdf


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
