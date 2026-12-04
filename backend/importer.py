"""CSV and Excel (.xlsx) question importer with preview and row-level validation."""

import csv
import io
from openpyxl import load_workbook

REQUIRED_COLUMNS = ["question", "answer"]
EXPECTED_COLUMNS = [
    "question",
    "option_a",
    "option_b",
    "option_c",
    "option_d",
    "answer",
    "category",
]


def _normalize_cell(val) -> str:
    if val is None:
        return ""
    return str(val).strip()


def _parse_csv_bytes(content: bytes) -> list[list[str]]:
    """Decode UTF-8 (with or without BOM) or fallback encodings cleanly."""
    text = None
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            text = content.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        raise ValueError("Unable to decode CSV file. Please save as CSV UTF-8.")

    reader = csv.reader(io.StringIO(text))
    return [[_normalize_cell(c) for c in row] for row in reader]


def _parse_xlsx_bytes(content: bytes) -> list[list[str]]:
    wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    ws = wb.active
    rows = []
    for row in ws.iter_rows(values_only=True):
        rows.append([_normalize_cell(c) for c in row])
    wb.close()
    return rows


def parse_and_validate_questions(filename: str, content: bytes) -> dict:
    """
    Parse .csv or .xlsx bytes and return:
    - valid_rows: list of normalized question dicts
    - preview_rows: list of every parsed row with row_number, data, valid, errors, is_oral
    - errors: list of summary error strings
    """
    lower = filename.lower()
    if lower.endswith(".csv"):
        raw_rows = _parse_csv_bytes(content)
    elif lower.endswith(".xlsx"):
        raw_rows = _parse_xlsx_bytes(content)
    else:
        raise ValueError("Unsupported file format. Please upload a .csv or .xlsx file.")

    # Filter completely blank trailing/leading rows
    non_empty_rows = [(idx + 1, r) for idx, r in enumerate(raw_rows) if any(cell != "" for cell in r)]
    if not non_empty_rows:
        raise ValueError("The uploaded file is empty.")

    header_row_num, header_cells = non_empty_rows[0]
    header_map = {}
    for col_idx, raw_col in enumerate(header_cells):
        norm_col = raw_col.strip().lower().replace(" ", "_")
        if norm_col:
            header_map[norm_col] = col_idx

    missing_headers = [col for col in REQUIRED_COLUMNS if col not in header_map]
    if missing_headers:
        raise ValueError(
            f"Missing required column(s) in row {header_row_num}: {', '.join(missing_headers)}. "
            f"Expected headers: {', '.join(EXPECTED_COLUMNS)}"
        )

    preview_rows = []
    valid_rows = []

    for row_num, cells in non_empty_rows[1:]:
        def get_col(name: str) -> str:
            idx = header_map.get(name)
            if idx is None or idx >= len(cells):
                return ""
            return cells[idx].strip()

        q_text = get_col("question")
        opt_a = get_col("option_a")
        opt_b = get_col("option_b")
        opt_c = get_col("option_c")
        opt_d = get_col("option_d")
        answer = get_col("answer")
        category = get_col("category") or "General"
        image_url = get_col("image_url")
        audio_url = get_col("audio_url")

        options = [opt_a, opt_b, opt_c, opt_d]
        filled_options = [o for o in options if o]
        is_oral = len(filled_options) == 0

        row_errors = []
        if not q_text:
            row_errors.append("Question text is empty")
        if not answer:
            row_errors.append("Answer is empty")

        if not is_oral:
            if len(filled_options) < 2:
                row_errors.append("MCQ should have at least 2 options, or leave all 4 options blank for an oral question")
            ans_upper = answer.upper()
            option_map = {"A": opt_a, "B": opt_b, "C": opt_c, "D": opt_d}
            if ans_upper in option_map:
                if not option_map[ans_upper]:
                    row_errors.append(f"Answer '{ans_upper}' points to an empty option")
                else:
                    answer = ans_upper

        item = {
            "question": q_text,
            "option_a": opt_a,
            "option_b": opt_b,
            "option_c": opt_c,
            "option_d": opt_d,
            "answer": answer,
            "category": category,
            "image_url": image_url,
            "audio_url": audio_url,
        }

        is_valid = len(row_errors) == 0
        if is_valid:
            valid_rows.append(item)

        preview_rows.append(
            {
                "row_number": row_num,
                "is_valid": is_valid,
                "is_oral": is_oral,
                "errors": row_errors,
                **item,
            }
        )

    return {
        "total_rows": len(preview_rows),
        "valid_count": len(valid_rows),
        "invalid_count": len(preview_rows) - len(valid_rows),
        "valid_rows": valid_rows,
        "preview_rows": preview_rows,
    }
