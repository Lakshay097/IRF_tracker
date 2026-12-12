#!/usr/bin/env python3
"""
make_tracker_xlsx.py — turns approval-tracker.mjs's rows JSON into a
formatted Excel workbook (IRF Approval Tracker.xlsx).

Reads  : $TRACKER_ROWS_FILE (default /tmp/approval-tracker-rows.json)
Writes : IRF Approval Tracker.xlsx (+ .csv mirror) next to the project README
       , or $TRACKER_OUTPUT_DIR if set.

Run:  python3 scripts/make_tracker_xlsx.py
"""

import json
import os
import sys
from datetime import datetime

try:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
except ImportError:
    sys.exit("openpyxl is required:  pip install openpyxl")

ROWS_FILE = os.environ.get(
    "TRACKER_ROWS_FILE", "/tmp/approval-tracker-rows.json"
)
OUTPUT_DIR = os.environ.get(
    "TRACKER_OUTPUT_DIR",
    # Next to the CSV the .mjs tracker writes (project root: two levels above
    # traveldesk/), so both reports live side by side in ~/Documents/IRF.
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))),
)

LEVELS = 6

# ---------------- styles ----------------

HEADER_FILL = PatternFill("solid", fgColor="1F4E78")
HEADER_FONT = Font(color="FFFFFF", bold=True, size=10)
THIN = Side(style="thin", color="D9D9D9")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)

STATUS_FILLS = {
    "Approved": "C6EFCE",       # green
    "Completed": "C6EFCE",
    "In Progress": "FFEB9C",    # amber
    "Pending": "FFEB9C",
    "Rejected": "FFC7CE",       # red
    "Expired": "FFC7CE",
    "Cancelled": "D9D9D9",      # grey
    "Invalid Request": "FFC7CE",
    "On Hold": "FFEB9C",
    "Not Required": "D9D9D9",   # grey — closed without the final approval
}
LEVEL_ACTION_FILLS = {
    "Approved": "C6EFCE",
    "Rejected": "FFC7CE",
    "Expired": "FFC7CE",
    "Pending": "FFF2CC",
    "Not Required": "D9D9D9",
    "Restarted": "D9D9D9",
}

HEADERS = ["IRF ID", "Submission ID", "Requested By", "Requester Email",
           "Department", "Type of Request", "Request For", "Created At",
           "Last Activity", "Status", "Pending On", "Waiting Since"]
for i in range(1, LEVELS + 1):
    HEADERS += [f"L{i} Approver", f"L{i} Approver Email", f"L{i} Action",
                f"L{i} Action Date", f"L{i} Waiting Since", f"L{i} Comment"]
HEADERS += ["Expired On", "Expired At", "Rejected By", "Rejected At",
            "Rejection Reason"]


import re

BASE_FIELD = {
    "IRF ID": "irfId",
    "Submission ID": "submissionId",
    "Requested By": "requestedBy",
    "Requester Email": "officialEmail",
    "Department": "department",
    "Type of Request": "requestType",
    "Request For": "requestFor",
    "Created At": "createdAt",
    "Last Activity": "updatedAt",
    "Status": "status",
    "Pending On": "pendingOn",
    "Waiting Since": "pendingSince",
    "Expired On": "expiredOn",
    "Expired At": "expiredAt",
    "Rejected By": "rejectedBy",
    "Rejected At": "rejectedAt",
    "Rejection Reason": "rejectReason",
}


def cell_value(row, header):
    # Level headers look like "L1 Approver", "L2 Action", … — but "Last Activity"
    # also starts with L, so match the full pattern instead of the first letter.
    level_match = re.match(r"^L(\d+) ", header)
    if level_match:
        n = int(level_match.group(1))
        levels = row.get("levels") or []
        level = levels[n - 1] if n - 1 < len(levels) else {}
        field = {
            "Approver": "label",
            "Approver Email": "emails",
            "Action": "action",
            "Action Date": "date",
            "Waiting Since": "since",
            "Comment": "comment",
        }[header.split(" ", 1)[1]]
        return (level or {}).get(field, "") or ""
    return row.get(BASE_FIELD.get(header, header), "") or ""


def main():
    if not os.path.exists(ROWS_FILE):
        sys.exit(f"rows file not found: {ROWS_FILE}\n"
                 "run scripts/approval-tracker.mjs first (or npm run tracker)")
    with open(ROWS_FILE) as fh:
        rows = json.load(fh)

    wb = Workbook()
    ws = wb.active
    ws.title = "Approval Tracker"

    # Header row
    ws.append(HEADERS)
    for col in range(1, len(HEADERS) + 1):
        c = ws.cell(row=1, column=col)
        c.fill = HEADER_FILL
        c.font = HEADER_FONT
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = BORDER
    ws.row_dimensions[1].height = 30
    ws.freeze_panes = "C2"

    # Data rows
    for r_idx, row in enumerate(rows, start=2):
        for c_idx, header in enumerate(HEADERS, start=1):
            c = ws.cell(row=r_idx, column=c_idx, value=cell_value(row, header))
            c.border = BORDER
            c.alignment = Alignment(vertical="top", wrap_text=c_idx >= 11)

        # status colour
        status = (row.get("status") or "").strip()
        status_cell = ws.cell(row=r_idx, column=HEADERS.index("Status") + 1)
        fill = STATUS_FILLS.get(status)
        if fill:
            status_cell.fill = PatternFill("solid", fgColor=fill)
            status_cell.font = Font(bold=True, size=10)

        # level action colours
        for n in range(1, LEVELS + 1):
            action_header = f"L{n} Action"
            action = (row.get("levels") or [{}]*(n))[n - 1].get("action", "") if n <= len(row.get("levels") or []) else ""
            idx = HEADERS.index(action_header) + 1
            fill = LEVEL_ACTION_FILLS.get(action)
            if fill:
                ws.cell(row=r_idx, column=idx).fill = PatternFill("solid", fgColor=fill)

    # Column widths
    widths = {"IRF ID": 12, "Submission ID": 20, "Requested By": 18,
              "Requester Email": 24, "Department": 16, "Type of Request": 18,
              "Request For": 12, "Created At": 17, "Last Activity": 17,
              "Status": 13, "Pending On": 34, "Waiting Since": 17,
              "Expired On": 26, "Expired At": 17, "Rejected By": 20,
              "Rejected At": 17, "Rejection Reason": 30}
    for c_idx, header in enumerate(HEADERS, start=1):
        if header in widths:
            width = widths[header]
        elif header.startswith("L"):
            field = header.split(" ", 1)[1]
            width = {"Approver": 18, "Approver Email": 24, "Action": 10,
                     "Action Date": 17, "Waiting Since": 17,
                     "Comment": 28}[field]
        else:
            width = 14
        ws.column_dimensions[get_column_letter(c_idx)].width = width

    # Auto-filter over the used range
    ws.auto_filter.ref = f"A1:{get_column_letter(len(HEADERS))}{len(rows) + 1}"

    # ---- Summary sheet ----
    summary = wb.create_sheet("Summary")
    summary.append(["IRF Approval Tracker"])
    summary["A1"].font = Font(bold=True, size=14)
    summary.append(["Generated", datetime.now().strftime("%Y-%m-%d %H:%M")])
    summary.append(["Total IRFs", len(rows)])
    summary.append([])
    summary.append(["Status", "Count"])
    from collections import Counter
    counts = Counter((r.get("status") or "(none)") for r in rows)
    for status, count in sorted(counts.items(), key=lambda kv: -kv[1]):
        row_n = summary.max_row + 1
        summary.cell(row=row_n, column=1, value=status)
        cc = summary.cell(row=row_n, column=2, value=count)
        fill = STATUS_FILLS.get(status)
        if fill:
            summary.cell(row=row_n, column=1).fill = PatternFill("solid", fgColor=fill)
        cc.font = Font(bold=True)
    for col, w in (("A", 20), ("B", 10)):
        summary.column_dimensions[col].width = w
    summary["A4"].font = Font(bold=True)
    summary["B4"].font = Font(bold=True)

    xlsx_path = os.path.join(OUTPUT_DIR, "IRF Approval Tracker.xlsx")
    wb.save(xlsx_path)
    print(f"✅ {len(rows)} row(s) -> {xlsx_path}")


if __name__ == "__main__":
    main()
