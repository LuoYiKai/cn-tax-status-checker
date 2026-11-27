# -*- coding: utf-8 -*-
"""Excel 读写：export 导出名单 / fill 回填状态。

export:
  python xlsx_io.py export --xlsx 名单.xlsx --sheet Sheet1 --name-col A --code-col B --out companies.json

fill:
  python xlsx_io.py fill --xlsx 名单.xlsx --sheet Sheet1 --status-col C --results results.json
"""
import argparse, json, sys
import openpyxl
from openpyxl.utils import column_index_from_string


def pick_sheet(wb, name):
    if not name:
        return wb[wb.sheetnames[0]]
    if name.isdigit():
        return wb.worksheets[int(name) - 1]
    return wb[name]


def cmd_export(a):
    wb = openpyxl.load_workbook(a.xlsx, data_only=True, read_only=True)
    ws = pick_sheet(wb, a.sheet)
    ni = column_index_from_string(a.name_col.upper())
    ci = column_index_from_string(a.code_col.upper())

    rows = []
    for idx, row in enumerate(ws.iter_rows(min_row=a.header_row + 1, max_col=max(ni, ci), values_only=True), start=a.header_row + 1):
        name = (str(row[ni - 1]).strip() if row[ni - 1] is not None else "")
        code = (str(row[ci - 1]).strip() if row[ci - 1] is not None else "")
        if not name and not code:
            continue
        rows.append({"row": idx, "name": name, "code": code})

    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, indent=1)
    print(json.dumps({"ok": True, "sheet": ws.title, "count": len(rows), "out": a.out}, ensure_ascii=False))


def cmd_fill(a):
    with open(a.results, encoding="utf-8") as f:
        results = json.load(f)

    wb = openpyxl.load_workbook(a.xlsx)
    ws = pick_sheet(wb, a.sheet)
    col = column_index_from_string(a.status_col.upper())

    if a.header:
        head = ws.cell(row=a.header_row, column=col).value
        if not head:
            ws.cell(row=a.header_row, column=col, value=a.header)

    written, skipped = 0, []
    for key, r in results.items():
        if not isinstance(r, dict) or not r.get("ok"):
            skipped.append(key)
            continue
        status = r.get("status") or ""
        if not status:
            skipped.append(key)
            continue
        # 多家登记状态冲突时，取第一条（通常是注册地），把全部记录留给 results.json 复核
        if "/" in status:
            status = status.split("/")[0]
        ws.cell(row=int(r["row"]), column=col, value=status)
        written += 1

    wb.save(a.xlsx)
    print(json.dumps({
        "ok": True,
        "sheet": ws.title,
        "range": "%s%d:%s%d" % (a.status_col.upper(), a.header_row + 1, a.status_col.upper(), ws.max_row),
        "written": written,
        "skipped": len(skipped),
    }, ensure_ascii=False))


def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)

    e = sub.add_parser("export")
    e.add_argument("--xlsx", required=True)
    e.add_argument("--sheet", default="")
    e.add_argument("--name-col", default="A")
    e.add_argument("--code-col", default="B")
    e.add_argument("--header-row", type=int, default=1)
    e.add_argument("--out", default="companies.json")
    e.set_defaults(func=cmd_export)

    f = sub.add_parser("fill")
    f.add_argument("--xlsx", required=True)
    f.add_argument("--sheet", default="")
    f.add_argument("--status-col", default="C")
    f.add_argument("--header-row", type=int, default=1)
    f.add_argument("--header", default="纳税人状态")
    f.add_argument("--results", required=True)
    f.set_defaults(func=cmd_fill)

    a = p.parse_args()
    try:
        a.func(a)
    except Exception as ex:  # 便于 Node 侧读取错误
        print(json.dumps({"ok": False, "error": str(ex)}, ensure_ascii=False))
        sys.exit(1)


if __name__ == "__main__":
    main()
