"""Generate templates/questions_template.xlsx matching the CSV template."""

import os
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEMPLATES_DIR = os.path.join(ROOT_DIR, "templates")


def build_xlsx_template():
    os.makedirs(TEMPLATES_DIR, exist_ok=True)
    wb = Workbook()
    ws = wb.active
    ws.title = "Questions"

    headers = ["question", "option_a", "option_b", "option_c", "option_d", "answer", "category"]
    ws.append(headers)

    header_fill = PatternFill(start_color="1E3A8A", end_color="1E3A8A", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font

    rows = [
        ["भारत की राजधानी क्या है?", "मुंबई", "नई दिल्ली", "कोलकाता", "चेन्नई", "B", "GK"],
        ["12 x 8 कितना होता है?", "", "", "", "", "96", "Maths"],
        ["Which gas do plants absorb from the atmosphere for photosynthesis?", "Oxygen", "Nitrogen", "Carbon Dioxide", "Hydrogen", "C", "Science"],
        ["Who is known as the Father of the Indian Constitution?", "Mahatma Gandhi", "Dr. B. R. Ambedkar", "Jawaharlal Nehru", "Sardar Patel", "B", "Civics"],
        ["Name the largest ocean on Earth.", "", "", "", "", "Pacific Ocean", "Geography"],
    ]
    for r in rows:
        ws.append(r)

    widths = [48, 20, 20, 20, 20, 18, 16]
    for idx, w in enumerate(widths, start=1):
        col_letter = chr(64 + idx)
        ws.column_dimensions[col_letter].width = w

    out_path = os.path.join(TEMPLATES_DIR, "questions_template.xlsx")
    wb.save(out_path)
    print(f"Created {out_path}")


if __name__ == "__main__":
    build_xlsx_template()
