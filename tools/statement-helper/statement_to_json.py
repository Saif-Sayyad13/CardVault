#!/usr/bin/env python3
# Offline statement-to-JSON helper for CardVault (never bundled in the web app).
# Strips 13-19 digit Luhn-valid numbers and emits integer minor units + YYYY-MM-DD.
import json
import re
import sys
from pathlib import Path

def luhn_valid(digits: str) -> bool:
    if not re.fullmatch(r"[0-9]{13,19}", digits):
        return False
    total = 0
    dbl = False
    for ch in reversed(digits):
        d = ord(ch) - 48
        if dbl:
            d *= 2
            if d > 9:
                d -= 9
        total += d
        dbl = not dbl
    return total % 10 == 0

def scrub_sensitive(line: str) -> str:
    def repl(match: re.Match[str]) -> str:
        raw = re.sub(r"[\s-]+", "", match.group(0))
        if luhn_valid(raw):
            return "****" + raw[-4:]
        return match.group(0)
    return re.sub(r"\b[0-9][0-9\s-]{11,22}[0-9]\b", repl, line)

def parse_lines(lines: list[str]) -> list[dict[str, object]]:
    txns: list[dict[str, object]] = []
    pat = re.compile(r"(\d{4}-\d{2}-\d{2})\s+(.+?)\s+(-?[0-9,]+\.\d{2})(?:\s*(CR))?$")
    for raw in lines:
        m = pat.match(scrub_sensitive(raw.strip()))
        if not m:
            continue
        date_str, merchant, amt_str, cr = m.groups()
        minor = int(round(float(amt_str.replace(",", "")) * 100))
        if cr == "CR" and minor > 0:
            minor = -minor
        if minor == 0:
            continue
        txns.append({"date": date_str, "merchant": merchant[:64], "amountMinor": minor, "category": "other", "channel": "pos", "region": "domestic"})
    return txns

def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: statement_to_json.py <statement.pdf>", file=sys.stderr)
        return 2
    import pdfplumber
    lines: list[str] = []
    with pdfplumber.open(Path(sys.argv[1])) as pdf:
        for page in pdf.pages:
            lines.extend((page.extract_text() or "").splitlines())
    print(json.dumps({"transactions": parse_lines(lines)}, indent=2))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
