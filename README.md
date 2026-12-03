# Wisdom The Global World School — Quiz Buzzer System

Real-time quiz buzzer platform built with **Flask + Flask-SocketIO + SQLite** and **React (Vite) PWA**. Works both **offline on local school Wi-Fi** and **online on Render**.

## Screens

| Route | User | Purpose |
| --- | --- | --- |
| `/admin` | Quiz Master | Login, Live Stage control, Questions & Excel/CSV Import, Teams & PINs, QR Code, Settings, Score Log & Undo |
| `/display` | TV / Projector | KBC-style neon hexagonal Question & Options, green answer reveal + fanfare music, background music toggle, dedicated Scoreboard button |
| `/play` | Team Phone (PWA) | Team selection, PIN login, auto-reconnect, giant Buzzer button (never receives answers) |

---

## Option 1: Local School Laptop (Offline Wi-Fi)

1. Double-click **`start.bat`** (or run `.\backend\.venv\Scripts\python.exe .\backend\app.py`).
2. Open **`http://127.0.0.1:5000/admin`** (Default Admin PIN: `1234`).
3. Connect the **TV / Projector** via HDMI to `http://127.0.0.1:5000/display`.
4. Connect **Team Phones** to the same Wi-Fi router and scan the QR code shown in `/admin` → **Teams & QR**.

---

## Option 2: Deploy on Render (Cloud / HTTPS + Full PWA Install)

This repository includes `render.yaml`, `build.sh`, `requirements.txt`, and `backend/wsgi.py`.

1. **Blueprint Deploy (Recommended):**
   - Go to **Render Dashboard → New → Blueprint**, connect this GitHub repo (`Wisdom-Quiz`), and Render will auto-configure from `render.yaml`.
2. **Manual Web Service Settings (if creating manually):**
   - **Runtime:** Python 3
   - **Build Command:** `./build.sh`
   - **Start Command:** `gunicorn --chdir backend --worker-class gthread --workers 1 --threads 50 --timeout 120 --bind 0.0.0.0:$PORT wsgi:app`
   - *(Keep `--workers 1` so real-time quiz state and Socket.IO rooms stay in one process.)*

---

## Importing Questions

Sample templates are provided in `templates/`:
- `templates/questions_template.csv` (UTF-8 for Hindi & English)
- `templates/questions_template.xlsx`

Columns: `question, option_a, option_b, option_c, option_d, answer, category`
- Leave `option_a` through `option_d` blank for **Oral Questions**.

## Running Tests

```powershell
.\backend\.venv\Scripts\pytest.exe backend\tests
```
