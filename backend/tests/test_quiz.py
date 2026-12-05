"""Comprehensive unit & integration tests for Wisdom Quiz Buzzer System."""

import io
import os
import sys
import tempfile

import pytest
from openpyxl import Workbook

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import create_app
import db
from importer import parse_and_validate_questions


@pytest.fixture()
def client_and_engine(tmp_path):
    db_file = str(tmp_path / "test_quiz.db")
    app, socketio, engine = create_app(db_path=db_file, start_timer_thread=False)
    app.config["TESTING"] = True
    with app.test_client() as client:
        yield client, engine, db_file


def admin_login(client, pin="1234"):
    res = client.post("/api/admin/login", json={"pin": pin})
    assert res.status_code == 200
    return res.get_json()["token"]


def test_default_seed_and_security_no_answers_on_play(client_and_engine):
    client, engine, _ = client_and_engine
    token = admin_login(client)

    # Show first question
    res = client.post("/api/admin/control/show_question", headers={"X-Admin-Token": token})
    assert res.status_code == 200

    # Admin state MUST have answer
    admin_state = res.get_json()["state"]
    assert admin_state["current_question"]["answer"]

    # Play state MUST NEVER expose answer
    play_res = client.get("/api/play/bootstrap")
    play_state = play_res.get_json()
    assert play_state["current_question"] is not None
    assert "answer" not in play_state["current_question"]

    # Display state hides answer until revealed
    disp_res = client.get("/api/display/state").get_json()
    assert "answer" not in disp_res["current_question"]

    # Reveal answer -> display shows answer, play STILL never sees answer
    client.post("/api/admin/control/reveal_answer", headers={"X-Admin-Token": token})
    disp_after = client.get("/api/display/state").get_json()
    assert disp_after["current_question"]["answer"]
    play_after = client.get("/api/play/bootstrap").get_json()
    assert "answer" not in play_after["current_question"]


def test_single_phone_per_team_and_reconnect_and_reset(client_and_engine):
    client, _, _ = client_and_engine
    token = admin_login(client)

    teams = client.get("/api/play/bootstrap").get_json()["teams"]
    team_a = teams[0]

    # Wrong PIN rejected
    bad_pin = client.post("/api/play/join", json={"team_id": team_a["id"], "pin": "9999"})
    assert bad_pin.status_code == 403

    # First phone joins with correct PIN
    join1 = client.post("/api/play/join", json={"team_id": team_a["id"], "pin": "1001"})
    assert join1.status_code == 200
    session_tok = join1.get_json()["session_token"]

    # Second phone (without session token) blocked
    join2 = client.post("/api/play/join", json={"team_id": team_a["id"], "pin": "1001"})
    assert join2.status_code == 403

    # Same phone reconnects after refresh
    reconn = client.post(
        "/api/play/reconnect",
        json={"team_id": team_a["id"], "session_token": session_tok},
    )
    assert reconn.status_code == 200

    # Admin resets phone binding -> second phone can now join
    reset_res = client.post(
        f"/api/admin/teams/{team_a['id']}/reset-phone",
        headers={"X-Admin-Token": token},
    )
    assert reset_res.status_code == 200
    join3 = client.post("/api/play/join", json={"team_id": team_a["id"], "pin": "1001"})
    assert join3.status_code == 200


def test_buzzer_first_lock_scoring_reopen_and_undo(client_and_engine):
    client, _, _ = client_and_engine
    token = admin_login(client)
    hdrs = {"X-Admin-Token": token}

    teams = client.get("/api/play/bootstrap").get_json()["teams"]
    t1, t2 = teams[0], teams[1]

    tok1 = client.post("/api/play/join", json={"team_id": t1["id"], "pin": "1001"}).get_json()["session_token"]
    tok2 = client.post("/api/play/join", json={"team_id": t2["id"], "pin": "1002"}).get_json()["session_token"]

    # Show question
    client.post("/api/admin/control/show_question", headers=hdrs)

    # Buzz before open -> rejected
    early = client.post("/api/play/buzz", json={"team_id": t1["id"], "session_token": tok1})
    assert early.status_code == 409

    # Open buzzer -> t1 buzzes first, t2 locked out
    client.post("/api/admin/control/open_buzzer", headers=hdrs)
    b1 = client.post("/api/play/buzz", json={"team_id": t1["id"], "session_token": tok1})
    assert b1.status_code == 200
    b2 = client.post("/api/play/buzz", json={"team_id": t2["id"], "session_token": tok2})
    assert b2.status_code == 409

    # Mark t1 wrong (allow_negative=0 so 0 clamped to 0, buzzer reopens for t2)
    w_res = client.post("/api/admin/control/mark_wrong", headers=hdrs)
    assert w_res.status_code == 200
    assert w_res.get_json()["state"]["phase"] == "BUZZER_OPEN"

    # t1 is locked out on same question; t2 can buzz
    b1_again = client.post("/api/play/buzz", json={"team_id": t1["id"], "session_token": tok1})
    assert b1_again.status_code == 409
    b2_now = client.post("/api/play/buzz", json={"team_id": t2["id"], "session_token": tok2})
    assert b2_now.status_code == 200

    # Mark t2 correct -> +10 pts
    c_res = client.post("/api/admin/control/mark_correct", headers=hdrs)
    assert c_res.status_code == 200
    scores = {t["id"]: t["score"] for t in c_res.get_json()["state"]["teams"]}
    assert scores[t2["id"]] == 10

    # Undo last -> t2 goes back to 0
    u_res = client.post("/api/admin/control/undo", headers=hdrs)
    assert u_res.status_code == 200
    scores_after_undo = {t["id"]: t["score"] for t in u_res.get_json()["state"]["teams"]}
    assert scores_after_undo[t2["id"]] == 0


def test_csv_and_xlsx_import_preview_with_hindi_and_oral():
    csv_text = (
        "question,option_a,option_b,option_c,option_d,answer,category\n"
        "भारत की राजधानी क्या है?,मुंबई,नई दिल्ली,कोलकाता,चेन्नई,B,GK\n"
        "12 x 8 कितना होता है?,,,,,96,Maths\n"
        ",A,B,C,D,A,Broken\n"
    ).encode("utf-8-sig")

    parsed = parse_and_validate_questions("sample.csv", csv_text)
    assert parsed["total_rows"] == 3
    assert parsed["valid_count"] == 2
    assert parsed["invalid_count"] == 1
    assert parsed["preview_rows"][1]["is_oral"] is True
    assert parsed["preview_rows"][2]["is_valid"] is False

    # Test Excel (.xlsx)
    wb = Workbook()
    ws = wb.active
    ws.append(["question", "option_a", "option_b", "option_c", "option_d", "answer", "category"])
    ws.append(["What is H2O?", "Salt", "Water", "Oxygen", "Gold", "B", "Science"])
    buf = io.BytesIO()
    wb.save(buf)
    parsed_xlsx = parse_and_validate_questions("deck.xlsx", buf.getvalue())
    assert parsed_xlsx["valid_count"] == 1
    assert parsed_xlsx["valid_rows"][0]["answer"] == "B"


def test_spa_routes_pwa_assets_qr_and_templates(client_and_engine):
    client, _, _ = client_and_engine
    for route in ("/", "/admin", "/display", "/play"):
        resp = client.get(route)
        assert resp.status_code == 200
        assert b"Wisdom" in resp.data

    for asset in ("/manifest.json", "/sw.js", "/icon-192.png", "/icon-512.png"):
        resp = client.get(asset)
        assert resp.status_code == 200

    qr_resp = client.get("/api/qr")
    assert qr_resp.status_code == 200
    assert qr_resp.mimetype == "image/png"

    csv_resp = client.get("/api/templates/csv")
    assert csv_resp.status_code == 200
    assert "भारत".encode("utf-8") in csv_resp.data

    xlsx_resp = client.get("/api/templates/xlsx")
    assert xlsx_resp.status_code == 200


def test_socketio_realtime_buzz_flow(tmp_path):
    db_file = str(tmp_path / "sio_quiz.db")
    app, socketio, engine = create_app(db_path=db_file, start_timer_thread=False)
    http_client = app.test_client()

    admin_tok = admin_login(http_client)
    teams = http_client.get("/api/play/bootstrap").get_json()["teams"]
    t1 = teams[0]
    play_tok = http_client.post(
        "/api/play/join", json={"team_id": t1["id"], "pin": "1001"}
    ).get_json()["session_token"]

    sio_display = socketio.test_client(app, flask_test_client=http_client)
    sio_play = socketio.test_client(app, flask_test_client=http_client)
    sio_admin = socketio.test_client(app, flask_test_client=http_client)

    sio_display.emit("join_role", {"role": "display"})
    sio_play.emit("join_role", {"role": "play", "team_id": t1["id"], "session_token": play_tok})
    sio_admin.emit("join_role", {"role": "admin", "token": admin_tok})

    # Drain initial join broadcasts
    sio_display.get_received()
    sio_play.get_received()
    sio_admin.get_received()

    http_client.post("/api/admin/control/show_question", headers={"X-Admin-Token": admin_tok})
    http_client.post("/api/admin/control/open_buzzer", headers={"X-Admin-Token": admin_tok})

    # Clear previous updates
    sio_display.get_received()
    sio_play.get_received()

    sio_play.emit("buzz", {"team_id": t1["id"], "session_token": play_tok})
    play_msgs = sio_play.get_received()
    disp_msgs = sio_display.get_received()

    acks = [m for m in play_msgs if m["name"] == "buzz_ack"]
    assert acks and acks[0]["args"][0]["ok"] is True

    disp_updates = [m for m in disp_msgs if m["name"] == "state_update"]
    assert disp_updates and disp_updates[-1]["args"][0]["phase"] == "BUZZED"
    assert disp_updates[-1]["args"][0]["active_team"]["id"] == t1["id"]

    # Toggle scoreboard remotely and verify auto-hide on next show_question
    sb_res = http_client.post("/api/admin/control/toggle_scoreboard", headers={"X-Admin-Token": admin_tok})
    assert sb_res.status_code == 200
    assert sb_res.get_json()["state"]["scoreboard_visible"] is True

    next_res = http_client.post("/api/admin/control/show_question", headers={"X-Admin-Token": admin_tok})
    assert next_res.status_code == 200
    assert next_res.get_json()["state"]["scoreboard_visible"] is False


def test_image_and_audio_question_upload_and_tv_control(tmp_path):
    from app import UPLOAD_DIR

    db_file = str(tmp_path / "media_quiz.db")
    app, socketio, engine = create_app(db_path=db_file, start_timer_thread=False)
    http_client = app.test_client()
    admin_tok = admin_login(http_client)
    hdrs = {"X-Admin-Token": admin_tok}

    created_files = []
    try:
        # Upload PNG image
        img_res = http_client.post(
            "/api/admin/upload-media",
            headers=hdrs,
            data={"file": (io.BytesIO(b"\x89PNG\r\n\x1a\nfakepng"), "clue.png")},
            content_type="multipart/form-data",
        )
        assert img_res.status_code == 200
        img_url = img_res.get_json()["url"]
        assert img_res.get_json()["media_type"] == "image"
        created_files.append(os.path.join(UPLOAD_DIR, os.path.basename(img_url)))

        # Upload MP3 audio
        aud_res = http_client.post(
            "/api/admin/upload-media",
            headers=hdrs,
            data={"file": (io.BytesIO(b"ID3fakemp3data"), "singer.mp3")},
            content_type="multipart/form-data",
        )
        assert aud_res.status_code == 200
        aud_url = aud_res.get_json()["url"]
        assert aud_res.get_json()["media_type"] == "audio"
        created_files.append(os.path.join(UPLOAD_DIR, os.path.basename(aud_url)))

        # Verify uploaded files are served cleanly
        assert http_client.get(img_url).status_code == 200
        assert http_client.get(aud_url).status_code == 200

        # Create media question
        q_res = http_client.post(
            "/api/admin/questions",
            headers=hdrs,
            json={
                "question": "Guess the Singer & Movie from the audio & picture!",
                "answer": "Arijit Singh",
                "category": "Music",
                "image_url": img_url,
                "audio_url": aud_url,
            },
        )
        assert q_res.status_code == 200
        created_q = q_res.get_json()["state"]["questions"][-1]

        # Join display socket & show media question
        sio_display = socketio.test_client(app, flask_test_client=http_client)
        sio_display.emit("join_role", {"role": "display"})
        sio_display.get_received()

        http_client.post(
            "/api/admin/control/show_question",
            headers=hdrs,
            json={"question_id": created_q["id"]},
        )
        sio_display.get_received()

        # Play audio on TV from admin
        ctl_res = http_client.post(
            "/api/admin/control/audio",
            headers=hdrs,
            json={"audio_action": "play"},
        )
        assert ctl_res.status_code == 200
        disp_msgs = sio_display.get_received()
        audio_evts = [m for m in disp_msgs if m["name"] == "audio_control"]
        assert audio_evts and audio_evts[0]["args"][0]["action"] == "play"
        assert audio_evts[0]["args"][0]["audio_url"] == aud_url

        # Play bootstrap has media URLs but NEVER answer
        play_q = http_client.get("/api/play/bootstrap").get_json()["current_question"]
        assert play_q["image_url"] == img_url
        assert play_q["audio_url"] == aud_url
        assert "answer" not in play_q
    finally:
        for fpath in created_files:
            if os.path.exists(fpath):
                os.remove(fpath)


def test_full_backup_export_and_restore_zip(tmp_path):
    import zipfile
    from app import UPLOAD_DIR

    db_file = str(tmp_path / "backup_quiz.db")
    app, socketio, engine = create_app(db_path=db_file, start_timer_thread=False)
    http_client = app.test_client()
    admin_tok = admin_login(http_client)
    hdrs = {"X-Admin-Token": admin_tok}

    restored_files = []
    try:
        img_bytes = b"\x89PNG\r\n\x1a\nexactimagebytes"
        aud_bytes = b"ID3exactaudiobytes"

        img_url = http_client.post(
            "/api/admin/upload-media",
            headers=hdrs,
            data={"file": (io.BytesIO(img_bytes), "actor.png")},
            content_type="multipart/form-data",
        ).get_json()["url"]
        aud_url = http_client.post(
            "/api/admin/upload-media",
            headers=hdrs,
            data={"file": (io.BytesIO(aud_bytes), "song.mp3")},
            content_type="multipart/form-data",
        ).get_json()["url"]

        img_path = os.path.join(UPLOAD_DIR, os.path.basename(img_url))
        aud_path = os.path.join(UPLOAD_DIR, os.path.basename(aud_url))
        restored_files.extend([img_path, aud_path])

        # Add custom question + adjust team name & score
        q_res = http_client.post(
            "/api/admin/questions",
            headers=hdrs,
            json={
                "question": "Identify the singer & photo",
                "answer": "Sonu Nigam",
                "category": "Music",
                "image_url": img_url,
                "audio_url": aud_url,
            },
        )
        assert q_res.status_code == 200
        team_id = q_res.get_json()["state"]["teams"][0]["id"]
        http_client.put(f"/api/admin/teams/{team_id}", headers=hdrs, json={"name": "Eagles"})
        http_client.post(
            "/api/admin/control/manual_score",
            headers=hdrs,
            json={"team_id": team_id, "delta": 25, "note": "Bonus"},
        )

        # Export full zip backup
        exp_res = http_client.get("/api/admin/export-backup", headers=hdrs)
        assert exp_res.status_code == 200
        zip_bytes = exp_res.data

        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            names = zf.namelist()
            assert "backup.json" in names
            assert f"uploads/{os.path.basename(img_url)}" in names
            assert f"uploads/{os.path.basename(aud_url)}" in names

        # Simulate Render restart wipe: clear questions, reset scores, delete uploaded media
        http_client.post("/api/admin/questions/clear", headers=hdrs)
        http_client.post("/api/admin/control/reset_quiz", headers=hdrs)
        http_client.put(f"/api/admin/teams/{team_id}", headers=hdrs, json={"name": "Wiped Team"})
        os.remove(img_path)
        os.remove(aud_path)
        assert http_client.get(img_url).status_code == 404

        # Restore from zip backup
        imp_res = http_client.post(
            "/api/admin/import-backup",
            headers=hdrs,
            data={"file": (io.BytesIO(zip_bytes), "wisdom-quiz-backup.zip")},
            content_type="multipart/form-data",
        )
        assert imp_res.status_code == 200
        restored_state = imp_res.get_json()["state"]

        matched_q = [q for q in restored_state["questions"] if q["question"] == "Identify the singer & photo"]
        assert len(matched_q) == 1
        assert matched_q[0]["image_url"] == img_url
        assert matched_q[0]["audio_url"] == aud_url

        restored_team = [t for t in restored_state["teams"] if t["id"] == team_id][0]
        assert restored_team["name"] == "Eagles"
        assert restored_team["score"] == 25

        # Media endpoints serve exact original bytes again
        assert http_client.get(img_url).data == img_bytes
        assert http_client.get(aud_url).data == aud_bytes
    finally:
        for fpath in restored_files:
            if os.path.exists(fpath):
                os.remove(fpath)

