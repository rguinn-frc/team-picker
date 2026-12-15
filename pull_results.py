#!/usr/bin/env python3
"""
Fetch the current results from a Google Sheet and save them as JSON.

This script expects the sheet to contain entries appended sequentially with a simple
two‑column structure (label and value), in one or more column pairs anywhere on
the first tab. Each entry begins with a row where the
label column is "matchup" and is followed by rows for "date", "Winning Team",
"Winning Player 1", "Winning Player 2", "Losing Team", "Losing Player 1",
and "Losing Player 2". When a new "matchup" label is encountered, a new entry
is started. The script groups these rows accordingly and writes a list of
dictionaries to results.json.

To configure which Google Sheet to pull from, set the SHEET_ID constant below
to the ID of your sheet (the long string in the sheet's URL). The sheet must
be published or shared publicly for this fetch to succeed without
authentication. Alternatively, you could use a service account and Google
Sheets API; however, this simple export keeps the project static.

The JSON output will be written to `results.json` in the repository root.
"""

import csv
import json
import os
import sys
from typing import List, Dict

import requests

# Replace this with your actual Google Sheets document ID. For example, if your
# sheet URL is https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxY/edit,
# then SHEET_ID should be "1AbCdEfGhIjKlMnOpQrStUvWxY".
SHEET_ID = "1ZS1sG6XIYgm1bOeSSqkQ8kQRUQyzImOlMWao6Nk0YLw"

def fetch_sheet_tsv(sheet_id: str) -> List[List[str]]:
    """Download the sheet as TSV and return rows of values."""
    export_url = f"https://docs.google.com/spreadsheets/d/{sheet_id}/export?format=tsv"
    resp = requests.get(export_url)
    resp.raise_for_status()
    lines = resp.text.splitlines()
    reader = csv.reader(lines, delimiter="\t")
    return list(reader)

def parse_column_pair(rows: List[List[str]], label_col: int) -> List[Dict[str, str]]:
    """Parse one label/value column pair (e.g. A/B is label_col=0) into entries."""
    value_col = label_col + 1
    entries: List[Dict[str, str]] = []
    current: Dict[str, str] | None = None
    for row in rows:
        if not row or len(row) <= value_col:
            continue
        label = row[label_col].strip()
        value = row[value_col].strip()
        if not label:
            continue
        if label.lower() == "matchup":
            # Starting a new entry
            if current:
                entries.append(current)
            current = {"matchup": value}
        else:
            if current is None:
                # Skip rows before first matchup label
                continue
            current[label] = value
    # append last entry
    if current:
        entries.append(current)
    return entries


def find_label_columns(rows: List[List[str]]) -> List[int]:
    """Every column that holds a "matchup" label, left to right."""
    cols = set()
    for row in rows:
        for col, cell in enumerate(row):
            if cell.strip().lower() == "matchup":
                cols.add(col)
    return sorted(cols)


def parse_entries(rows: List[List[str]]) -> List[Dict[str, str]]:
    """Group rows into entries.

    Results live in label/value column pairs (A/B, then D/E, and so on as new
    pairs get started). Rather than assuming where the pairs sit, find every
    column containing a "matchup" label and read its values from the column
    just to the right. That way blocks can be moved, spaced unevenly, or have
    unrelated columns between them. Pairs are parsed left to right and their
    entries concatenated in order.
    """
    entries: List[Dict[str, str]] = []
    for label_col in find_label_columns(rows):
        entries.extend(parse_column_pair(rows, label_col))
    return entries

def column_name(col: int) -> str:
    name = ""
    col += 1
    while col:
        col, rem = divmod(col - 1, 26)
        name = chr(65 + rem) + name
    return name

def main() -> None:
    if not SHEET_ID or SHEET_ID == "placeholder":
        print("SHEET_ID is not configured; skipping results fetch.")
        return
    # Exit non-zero on any problem so the workflow run fails visibly (and
    # skips the commit step) instead of quietly publishing bad data.
    try:
        rows = fetch_sheet_tsv(SHEET_ID)
    except requests.RequestException as e:
        sys.exit(f"Failed to fetch the sheet: {e}")
    entries = parse_entries(rows)
    if not entries:
        sys.exit("Found no games in the sheet (no 'matchup' labels); leaving results.json unchanged.")
    out_path = os.path.join(os.path.dirname(__file__), "results.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(entries, f, indent=2)
    cols = ", ".join(column_name(c) for c in find_label_columns(rows))
    print(f"Fetched {len(entries)} entries (label columns {cols}) and wrote results.json")

if __name__ == "__main__":
    main()