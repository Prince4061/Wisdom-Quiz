"""SQLite database initialization and data access helpers for Wisdom Quiz Buzzer System."""

import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

DEFAULT_DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "quiz.db")

TEAM_COLORS = [
    "#2563EB",  # Royal Blue
    "#DC2626",  # Crimson Red
    "#059669",  # Emerald Green
    "#D97706",  # Amber Gold
    "#7C3AED",  # Violet
    "#DB2777",  # Pink
    "#0891B2",  # Cyan
    "#EA580C",  # Orange
]

DEFAULT_SETTINGS = {
    "quiz_title": "Wisdom The Global World School — Quiz",
    "correct_points": "10",
    "wrong_penalty": "-1",
    "allow_negative": "0",
    "reopen_on_wrong": "1",
    "buzzer_seconds": "15",
    "answer_seconds": "10",
    "admin_pin": "1234",
}

SAMPLE_QUESTIONS = [
    {
        "question": "भारत की राजधानी क्या है?",
        "option_a": "मुंबई",
        "option_b": "नई दिल्ली",
        "option_c": "कोलकाता",
        "option_d": "चेन्नई",
        "answer": "B",
        "category": "GK",
    },
    {
        "question": "12 x 8 कितना होता है?",
        "option_a": "",
        "option_b": "",
        "option_c": "",
        "option_d": "",
        "answer": "96",
        "category": "Maths",
    },
    {
        "question": "Which planet is known as the Red Planet?",
        "option_a": "Venus",
        "option_b": "Mars",
        "option_c": "Jupiter",
        "option_d": "Saturn",
        "answer": "B",
        "category": "Science",
    },
    {
        "question": "Who wrote the Indian National Anthem 'Jana Gana Mana'?",
        "option_a": "Bankim Chandra Chatterjee",
        "option_b": "Rabindranath Tagore",
        "option_c": "Sarojini Naidu",
        "option_d": "Subhas Chandra Bose",
        "answer": "B",
        "category": "History",
    },
    {
        "question": "सौरमंडल का सबसे बड़ा ग्रह कौन सा है?",
        "option_a": "",
        "option_b": "",
        "option_c": "",
        "option_d": "",
        "answer": "बृहस्पति (Jupiter)",
        "category": "Science",
    },
]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_db_path() -> str:
    return os.environ.get("QUIZ_DB_PATH", DEFAULT_DB_PATH)


@contextmanager
def get_conn(db_path: str | None = None):
    path = db_path or get_db_path()
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: str | None = None, seed_defaults: bool = True) -> None:
    with get_conn(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS teams (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                pin TEXT NOT NULL,
                session_token TEXT,
                color TEXT NOT NULL DEFAULT '#2563EB',
                sort_order INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS questions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                question TEXT NOT NULL,
                option_a TEXT NOT NULL DEFAULT '',
                option_b TEXT NOT NULL DEFAULT '',
                option_c TEXT NOT NULL DEFAULT '',
                option_d TEXT NOT NULL DEFAULT '',
                answer TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'General',
                image_url TEXT NOT NULL DEFAULT '',
                audio_url TEXT NOT NULL DEFAULT '',
                sort_order INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'pending'
            );

            CREATE TABLE IF NOT EXISTS buzzes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                question_id INTEGER NOT NULL,
                team_id INTEGER NOT NULL,
                round_attempt INTEGER NOT NULL DEFAULT 1,
                buzzed_at TEXT NOT NULL,
                server_ms INTEGER NOT NULL,
                outcome TEXT NOT NULL DEFAULT 'locked',
                FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE,
                FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS score_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                team_id INTEGER NOT NULL,
                question_id INTEGER,
                delta INTEGER NOT NULL,
                reason TEXT NOT NULL,
                note TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                reverted INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
                FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE SET NULL
            );
            """
        )

        # Safe migration for existing databases adding media columns
        existing_q_cols = {
            r["name"] for r in conn.execute("PRAGMA table_info(questions)").fetchall()
        }
        if "image_url" not in existing_q_cols:
            conn.execute("ALTER TABLE questions ADD COLUMN image_url TEXT NOT NULL DEFAULT ''")
        if "audio_url" not in existing_q_cols:
            conn.execute("ALTER TABLE questions ADD COLUMN audio_url TEXT NOT NULL DEFAULT ''")

        # Ensure default settings exist
        for k, v in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (k, v),
            )

        if seed_defaults:
            team_count = conn.execute("SELECT COUNT(*) FROM teams").fetchone()[0]
            if team_count == 0:
                for idx in range(4):
                    conn.execute(
                        """
                        INSERT INTO teams (name, pin, color, sort_order, is_active)
                        VALUES (?, ?, ?, ?, 1)
                        """,
                        (
                            f"Team {chr(65 + idx)}",
                            f"{1001 + idx}",
                            TEAM_COLORS[idx % len(TEAM_COLORS)],
                            idx + 1,
                        ),
                    )

            q_count = conn.execute("SELECT COUNT(*) FROM questions").fetchone()[0]
            if q_count == 0:
                for idx, q in enumerate(SAMPLE_QUESTIONS, start=1):
                    conn.execute(
                        """
                        INSERT INTO questions (
                            question, option_a, option_b, option_c, option_d,
                            answer, category, sort_order, status
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')
                        """,
                        (
                            q["question"],
                            q["option_a"],
                            q["option_b"],
                            q["option_c"],
                            q["option_d"],
                            q["answer"],
                            q["category"],
                            idx,
                        ),
                    )


def get_settings(db_path: str | None = None) -> dict:
    with get_conn(db_path) as conn:
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
    raw = {**DEFAULT_SETTINGS, **{r["key"]: r["value"] for r in rows}}
    return {
        "quiz_title": raw["quiz_title"],
        "correct_points": int(raw["correct_points"]),
        "wrong_penalty": int(raw["wrong_penalty"]),
        "allow_negative": raw["allow_negative"] == "1",
        "reopen_on_wrong": raw["reopen_on_wrong"] == "1",
        "buzzer_seconds": max(3, int(raw["buzzer_seconds"])),
        "answer_seconds": max(3, int(raw["answer_seconds"])),
        "admin_pin": raw["admin_pin"],
    }


def get_public_settings(db_path: str | None = None) -> dict:
    s = get_settings(db_path)
    s.pop("admin_pin", None)
    return s


def update_settings(updates: dict, db_path: str | None = None) -> dict:
    allowed = set(DEFAULT_SETTINGS.keys())
    with get_conn(db_path) as conn:
        for k, v in updates.items():
            if k not in allowed:
                continue
            if k in ("allow_negative", "reopen_on_wrong"):
                val_str = "1" if bool(v) and str(v) not in ("0", "false", "False") else "0"
            elif k in ("correct_points", "wrong_penalty", "buzzer_seconds", "answer_seconds"):
                val_str = str(int(v))
            else:
                val_str = str(v).strip()
                if k == "admin_pin" and not val_str:
                    continue
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (k, val_str),
            )
    return get_settings(db_path)


def get_teams_with_scores(
    include_sensitive: bool = False,
    online_team_ids: set[int] | None = None,
    db_path: str | None = None,
) -> list[dict]:
    online_ids = online_team_ids or set()
    with get_conn(db_path) as conn:
        rows = conn.execute(
            """
            SELECT
                t.id, t.name, t.pin, t.session_token, t.color, t.sort_order, t.is_active,
                COALESCE(SUM(CASE WHEN sl.reverted = 0 THEN sl.delta ELSE 0 END), 0) AS score
            FROM teams t
            LEFT JOIN score_log sl ON sl.team_id = t.id
            GROUP BY t.id
            ORDER BY t.sort_order ASC, t.id ASC
            """
        ).fetchall()

    result = []
    for r in rows:
        item = {
            "id": r["id"],
            "name": r["name"],
            "color": r["color"],
            "sort_order": r["sort_order"],
            "is_active": bool(r["is_active"]),
            "score": int(r["score"]),
            "phone_bound": bool(r["session_token"]),
            "online": r["id"] in online_ids,
        }
        if include_sensitive:
            item["pin"] = r["pin"]
        result.append(item)
    return result


def get_team_by_id(team_id: int, db_path: str | None = None) -> dict | None:
    with get_conn(db_path) as conn:
        row = conn.execute(
            """
            SELECT
                t.id, t.name, t.pin, t.session_token, t.color, t.sort_order, t.is_active,
                COALESCE(SUM(CASE WHEN sl.reverted = 0 THEN sl.delta ELSE 0 END), 0) AS score
            FROM teams t
            LEFT JOIN score_log sl ON sl.team_id = t.id
            WHERE t.id = ?
            GROUP BY t.id
            """,
            (team_id,),
        ).fetchone()
    if not row:
        return None
    return dict(row)


def bind_team_phone(
    team_id: int,
    pin: str,
    existing_token: str | None = None,
    db_path: str | None = None,
) -> tuple[bool, str, dict | None]:
    """Verify PIN and enforce one-phone-per-team while allowing auto-reconnect."""
    with get_conn(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM teams WHERE id = ? AND is_active = 1",
            (team_id,),
        ).fetchone()
        if not row:
            return False, "Team not found or inactive.", None
        if str(row["pin"]).strip() != str(pin).strip():
            return False, "Incorrect PIN for this team.", None

        current_token = row["session_token"]
        if current_token:
            if existing_token and existing_token == current_token:
                token = current_token
            else:
                return (
                    False,
                    "Another phone is already connected to this team. Ask Quiz Master to reset the team phone session.",
                    None,
                )
        else:
            token = existing_token or uuid.uuid4().hex
            conn.execute(
                "UPDATE teams SET session_token = ? WHERE id = ?",
                (token, team_id),
            )

    team = get_team_by_id(team_id, db_path)
    return True, "Connected", {"team": team, "session_token": token}


def reconnect_team_token(team_id: int, session_token: str, db_path: str | None = None) -> dict | None:
    if not session_token:
        return None
    with get_conn(db_path) as conn:
        row = conn.execute(
            "SELECT id FROM teams WHERE id = ? AND session_token = ? AND is_active = 1",
            (team_id, session_token),
        ).fetchone()
    if not row:
        return None
    return get_team_by_id(team_id, db_path)


def reset_team_session(team_id: int, db_path: str | None = None) -> bool:
    with get_conn(db_path) as conn:
        cur = conn.execute(
            "UPDATE teams SET session_token = NULL WHERE id = ?",
            (team_id,),
        )
        return cur.rowcount > 0


def set_team_count(count: int, db_path: str | None = None) -> list[dict]:
    """Configure exact number of teams (1..20), preserving existing teams where possible."""
    count = max(1, min(20, int(count)))
    with get_conn(db_path) as conn:
        existing = conn.execute(
            "SELECT id, sort_order FROM teams ORDER BY sort_order ASC, id ASC"
        ).fetchall()
        current_len = len(existing)
        if current_len < count:
            for idx in range(current_len, count):
                label = chr(65 + idx) if idx < 26 else str(idx + 1)
                conn.execute(
                    """
                    INSERT INTO teams (name, pin, color, sort_order, is_active)
                    VALUES (?, ?, ?, ?, 1)
                    """,
                    (
                        f"Team {label}",
                        f"{1001 + idx}",
                        TEAM_COLORS[idx % len(TEAM_COLORS)],
                        idx + 1,
                    ),
                )
        elif current_len > count:
            to_remove = [r["id"] for r in existing[count:]]
            placeholders = ",".join("?" for _ in to_remove)
            conn.execute(f"DELETE FROM teams WHERE id IN ({placeholders})", to_remove)
    return get_teams_with_scores(include_sensitive=True, db_path=db_path)


def create_team(name: str, pin: str, color: str | None = None, db_path: str | None = None) -> dict:
    with get_conn(db_path) as conn:
        max_order = conn.execute("SELECT COALESCE(MAX(sort_order), 0) FROM teams").fetchone()[0]
        chosen_color = color or TEAM_COLORS[max_order % len(TEAM_COLORS)]
        cur = conn.execute(
            """
            INSERT INTO teams (name, pin, color, sort_order, is_active)
            VALUES (?, ?, ?, ?, 1)
            """,
            (name.strip(), str(pin).strip(), chosen_color, max_order + 1),
        )
        team_id = cur.lastrowid
    return get_team_by_id(team_id, db_path)


def update_team(team_id: int, data: dict, db_path: str | None = None) -> dict | None:
    fields = []
    values = []
    for col in ("name", "pin", "color", "sort_order", "is_active"):
        if col in data:
            val = data[col]
            if col == "is_active":
                val = 1 if bool(val) else 0
            elif col == "sort_order":
                val = int(val)
            else:
                val = str(val).strip()
            fields.append(f"{col} = ?")
            values.append(val)
    if not fields:
        return get_team_by_id(team_id, db_path)
    values.append(team_id)
    with get_conn(db_path) as conn:
        conn.execute(f"UPDATE teams SET {', '.join(fields)} WHERE id = ?", values)
    return get_team_by_id(team_id, db_path)


def delete_team(team_id: int, db_path: str | None = None) -> bool:
    with get_conn(db_path) as conn:
        cur = conn.execute("DELETE FROM teams WHERE id = ?", (team_id,))
        return cur.rowcount > 0


def _serialize_question(r, include_answer: bool = True) -> dict:
    item = {
        "id": r["id"],
        "question": r["question"],
        "option_a": r["option_a"],
        "option_b": r["option_b"],
        "option_c": r["option_c"],
        "option_d": r["option_d"],
        "category": r["category"],
        "image_url": r["image_url"] if "image_url" in r.keys() else "",
        "audio_url": r["audio_url"] if "audio_url" in r.keys() else "",
        "sort_order": r["sort_order"],
        "status": r["status"],
        "is_oral": not any(
            [r["option_a"].strip(), r["option_b"].strip(), r["option_c"].strip(), r["option_d"].strip()]
        ),
    }
    if include_answer:
        item["answer"] = r["answer"]
    return item


def list_questions(include_answer: bool = True, db_path: str | None = None) -> list[dict]:
    with get_conn(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM questions ORDER BY sort_order ASC, id ASC"
        ).fetchall()
    return [_serialize_question(r, include_answer=include_answer) for r in rows]


def get_question(question_id: int, include_answer: bool = True, db_path: str | None = None) -> dict | None:
    with get_conn(db_path) as conn:
        r = conn.execute("SELECT * FROM questions WHERE id = ?", (question_id,)).fetchone()
    if not r:
        return None
    return _serialize_question(r, include_answer=include_answer)


def create_question(data: dict, db_path: str | None = None) -> dict:
    with get_conn(db_path) as conn:
        max_order = conn.execute("SELECT COALESCE(MAX(sort_order), 0) FROM questions").fetchone()[0]
        cur = conn.execute(
            """
            INSERT INTO questions (
                question, option_a, option_b, option_c, option_d,
                answer, category, image_url, audio_url, sort_order, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
            """,
            (
                str(data.get("question", "")).strip(),
                str(data.get("option_a", "")).strip(),
                str(data.get("option_b", "")).strip(),
                str(data.get("option_c", "")).strip(),
                str(data.get("option_d", "")).strip(),
                str(data.get("answer", "")).strip(),
                str(data.get("category", "General")).strip() or "General",
                str(data.get("image_url", "")).strip(),
                str(data.get("audio_url", "")).strip(),
                int(data.get("sort_order", max_order + 1)),
            ),
        )
        qid = cur.lastrowid
    return get_question(qid, include_answer=True, db_path=db_path)


def bulk_insert_questions(rows: list[dict], replace_existing: bool = False, db_path: str | None = None) -> int:
    with get_conn(db_path) as conn:
        if replace_existing:
            conn.execute("DELETE FROM questions")
            max_order = 0
        else:
            max_order = conn.execute("SELECT COALESCE(MAX(sort_order), 0) FROM questions").fetchone()[0]

        inserted = 0
        for idx, item in enumerate(rows, start=1):
            conn.execute(
                """
                INSERT INTO questions (
                    question, option_a, option_b, option_c, option_d,
                    answer, category, image_url, audio_url, sort_order, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
                """,
                (
                    item["question"],
                    item.get("option_a", ""),
                    item.get("option_b", ""),
                    item.get("option_c", ""),
                    item.get("option_d", ""),
                    item["answer"],
                    item.get("category", "General") or "General",
                    str(item.get("image_url", "")).strip(),
                    str(item.get("audio_url", "")).strip(),
                    max_order + idx,
                ),
            )
            inserted += 1
    return inserted


def update_question(question_id: int, data: dict, db_path: str | None = None) -> dict | None:
    fields = []
    values = []
    for col in ("question", "option_a", "option_b", "option_c", "option_d", "answer", "category", "image_url", "audio_url", "sort_order", "status"):
        if col in data:
            val = int(data[col]) if col == "sort_order" else str(data[col]).strip()
            fields.append(f"{col} = ?")
            values.append(val)
    if not fields:
        return get_question(question_id, include_answer=True, db_path=db_path)
    values.append(question_id)
    with get_conn(db_path) as conn:
        conn.execute(f"UPDATE questions SET {', '.join(fields)} WHERE id = ?", values)
    return get_question(question_id, include_answer=True, db_path=db_path)


def delete_question(question_id: int, db_path: str | None = None) -> bool:
    with get_conn(db_path) as conn:
        cur = conn.execute("DELETE FROM questions WHERE id = ?", (question_id,))
        return cur.rowcount > 0


def clear_all_questions(db_path: str | None = None) -> int:
    with get_conn(db_path) as conn:
        cur = conn.execute("DELETE FROM questions")
        return cur.rowcount


def set_question_status(question_id: int, status: str, db_path: str | None = None) -> None:
    with get_conn(db_path) as conn:
        conn.execute("UPDATE questions SET status = ? WHERE id = ?", (status, question_id))


def record_buzz(
    question_id: int,
    team_id: int,
    round_attempt: int,
    server_ms: int,
    outcome: str = "locked",
    db_path: str | None = None,
) -> int:
    with get_conn(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO buzzes (question_id, team_id, round_attempt, buzzed_at, server_ms, outcome)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (question_id, team_id, round_attempt, utc_now_iso(), server_ms, outcome),
        )
        return cur.lastrowid


def update_buzz_outcome(buzz_id: int, outcome: str, db_path: str | None = None) -> None:
    with get_conn(db_path) as conn:
        conn.execute("UPDATE buzzes SET outcome = ? WHERE id = ?", (outcome, buzz_id))


def add_score_log(
    team_id: int,
    delta: int,
    reason: str,
    question_id: int | None = None,
    note: str = "",
    db_path: str | None = None,
) -> dict:
    with get_conn(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO score_log (team_id, question_id, delta, reason, note, created_at, reverted)
            VALUES (?, ?, ?, ?, ?, ?, 0)
            """,
            (team_id, question_id, int(delta), reason, note, utc_now_iso()),
        )
        log_id = cur.lastrowid
        row = conn.execute("SELECT * FROM score_log WHERE id = ?", (log_id,)).fetchone()
    return dict(row)


def get_score_logs(limit: int = 50, db_path: str | None = None) -> list[dict]:
    with get_conn(db_path) as conn:
        rows = conn.execute(
            """
            SELECT sl.*, t.name AS team_name, t.color AS team_color
            FROM score_log sl
            JOIN teams t ON t.id = sl.team_id
            ORDER BY sl.id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [dict(r) for r in rows]


def undo_last_score_log(db_path: str | None = None) -> dict | None:
    with get_conn(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM score_log WHERE reverted = 0 ORDER BY id DESC LIMIT 1"
        ).fetchone()
        if not row:
            return None
        conn.execute("UPDATE score_log SET reverted = 1 WHERE id = ?", (row["id"],))
        return dict(row)


def reset_all_scores_and_progress(db_path: str | None = None) -> None:
    with get_conn(db_path) as conn:
        conn.execute("DELETE FROM buzzes")
        conn.execute("DELETE FROM score_log")
        conn.execute("UPDATE questions SET status = 'pending'")


def export_backup_payload(db_path: str | None = None) -> dict:
    with get_conn(db_path) as conn:
        settings_rows = conn.execute("SELECT key, value FROM settings ORDER BY key ASC").fetchall()
        teams_rows = conn.execute("SELECT * FROM teams ORDER BY sort_order ASC, id ASC").fetchall()
        q_rows = conn.execute("SELECT * FROM questions ORDER BY sort_order ASC, id ASC").fetchall()
        buzz_rows = conn.execute("SELECT * FROM buzzes ORDER BY id ASC").fetchall()
        log_rows = conn.execute("SELECT * FROM score_log ORDER BY id ASC").fetchall()

    return {
        "version": 1,
        "exported_at": utc_now_iso(),
        "settings": {r["key"]: r["value"] for r in settings_rows},
        "teams": [dict(r) for r in teams_rows],
        "questions": [dict(r) for r in q_rows],
        "buzzes": [dict(r) for r in buzz_rows],
        "score_log": [dict(r) for r in log_rows],
    }


def import_backup_payload(payload: dict, db_path: str | None = None) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("Invalid backup payload.")
    teams = payload.get("teams")
    questions = payload.get("questions")
    if not isinstance(teams, list) or not isinstance(questions, list):
        raise ValueError("Backup file is missing teams or questions data.")

    settings = payload.get("settings") or {}
    buzzes = payload.get("buzzes") or []
    score_log = payload.get("score_log") or []

    with get_conn(db_path) as conn:
        conn.execute("DELETE FROM buzzes")
        conn.execute("DELETE FROM score_log")
        conn.execute("DELETE FROM questions")
        conn.execute("DELETE FROM teams")

        for k, v in settings.items():
            if k in DEFAULT_SETTINGS:
                conn.execute(
                    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (str(k), str(v)),
                )

        for t in teams:
            conn.execute(
                """
                INSERT INTO teams (id, name, pin, session_token, color, sort_order, is_active)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    int(t["id"]),
                    str(t["name"]),
                    str(t["pin"]),
                    t.get("session_token"),
                    str(t.get("color", "#2563EB")),
                    int(t.get("sort_order", 0)),
                    1 if t.get("is_active", 1) else 0,
                ),
            )

        for q in questions:
            conn.execute(
                """
                INSERT INTO questions (
                    id, question, option_a, option_b, option_c, option_d,
                    answer, category, image_url, audio_url, sort_order, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    int(q["id"]),
                    str(q["question"]),
                    str(q.get("option_a", "")),
                    str(q.get("option_b", "")),
                    str(q.get("option_c", "")),
                    str(q.get("option_d", "")),
                    str(q["answer"]),
                    str(q.get("category", "General") or "General"),
                    str(q.get("image_url", "")),
                    str(q.get("audio_url", "")),
                    int(q.get("sort_order", 0)),
                    str(q.get("status", "pending") or "pending"),
                ),
            )

        valid_q_ids = {int(q["id"]) for q in questions}
        valid_t_ids = {int(t["id"]) for t in teams}

        for b in buzzes:
            if int(b["question_id"]) in valid_q_ids and int(b["team_id"]) in valid_t_ids:
                conn.execute(
                    """
                    INSERT INTO buzzes (id, question_id, team_id, round_attempt, buzzed_at, server_ms, outcome)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        int(b["id"]),
                        int(b["question_id"]),
                        int(b["team_id"]),
                        int(b.get("round_attempt", 1)),
                        str(b.get("buzzed_at", utc_now_iso())),
                        int(b.get("server_ms", 0)),
                        str(b.get("outcome", "locked")),
                    ),
                )

        for sl in score_log:
            if int(sl["team_id"]) in valid_t_ids:
                qid = sl.get("question_id")
                if qid is not None and int(qid) not in valid_q_ids:
                    qid = None
                conn.execute(
                    """
                    INSERT INTO score_log (id, team_id, question_id, delta, reason, note, created_at, reverted)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        int(sl["id"]),
                        int(sl["team_id"]),
                        int(qid) if qid is not None else None,
                        int(sl["delta"]),
                        str(sl.get("reason", "manual")),
                        str(sl.get("note", "")),
                        str(sl.get("created_at", utc_now_iso())),
                        1 if sl.get("reverted", 0) else 0,
                    ),
                )

    return {
        "teams": len(teams),
        "questions": len(questions),
        "score_log": len(score_log),
    }
