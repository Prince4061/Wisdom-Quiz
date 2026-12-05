"""Flask + Flask-SocketIO server for Wisdom The Global World School Quiz Buzzer System."""

import functools
import io
import json
import os
import socket
import threading
import time
import uuid
import zipfile
from datetime import datetime

import qrcode
from flask import Flask, jsonify, request, send_file, send_from_directory
from flask_socketio import SocketIO, emit, join_room
from werkzeug.middleware.proxy_fix import ProxyFix

import db
from importer import parse_and_validate_questions
from quiz_engine import QuizEngine

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(BASE_DIR)
FRONTEND_DIST = os.path.join(PROJECT_ROOT, "frontend", "dist")
TEMPLATES_DIR = os.path.join(PROJECT_ROOT, "templates")
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}
AUDIO_EXTENSIONS = {".mp3", ".wav", ".ogg", ".m4a", ".aac", ".webm"}


def get_lan_ips() -> list[str]:
    ips = []
    # Primary route probe (does not send network packets)
    for target in ("192.168.1.1", "10.0.0.1", "8.8.8.8"):
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.settimeout(0.2)
            s.connect((target, 80))
            ip = s.getsockname()[0]
            s.close()
            if ip and not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
        except OSError:
            pass

    try:
        hostname = socket.gethostname()
        _, _, addr_list = socket.gethostbyname_ex(hostname)
        for ip in addr_list:
            if not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except OSError:
        pass

    return ips or ["127.0.0.1"]


def create_app(db_path: str | None = None, start_timer_thread: bool = True) -> tuple[Flask, SocketIO, QuizEngine]:
    resolved_db = db_path or db.get_db_path()
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    db.init_db(resolved_db, seed_defaults=True)

    app = Flask(__name__, static_folder=None)
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
    app.config["SECRET_KEY"] = os.environ.get("QUIZ_SECRET_KEY", "wisdom-global-school-quiz-2026")
    app.config["MAX_CONTENT_LENGTH"] = 100 * 1024 * 1024  # 100MB upload limit for media & zip backups

    socketio = SocketIO(
        app,
        cors_allowed_origins="*",
        async_mode="threading",
        ping_timeout=10,
        ping_interval=5,
    )

    engine = QuizEngine(resolved_db)
    admin_tokens: set[str] = set()
    sid_meta: dict[str, dict] = {}

    def broadcast_all_roles() -> None:
        socketio.emit("state_update", engine.get_state("admin"), to="room_admin")
        socketio.emit("state_update", engine.get_state("display"), to="room_display")
        socketio.emit("state_update", engine.get_state("play"), to="room_play")

    engine.set_change_callback(broadcast_all_roles)

    def require_admin(fn):
        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            token = request.headers.get("X-Admin-Token") or request.args.get("token")
            if not token or token not in admin_tokens:
                return jsonify({"ok": False, "error": "Admin authentication required."}), 401
            return fn(*args, **kwargs)

        return wrapper

    # ---------------- Auth & Connection Info ----------------

    @app.post("/api/admin/login")
    def api_admin_login():
        body = request.get_json(silent=True) or {}
        pin = str(body.get("pin", "")).strip()
        settings = db.get_settings(resolved_db)
        if pin != settings["admin_pin"]:
            return jsonify({"ok": False, "error": "Invalid Admin PIN."}), 403
        token = uuid.uuid4().hex
        admin_tokens.add(token)
        return jsonify({"ok": True, "token": token, "state": engine.get_state("admin")})

    @app.post("/api/admin/logout")
    @require_admin
    def api_admin_logout():
        token = request.headers.get("X-Admin-Token")
        if token:
            admin_tokens.discard(token)
        return jsonify({"ok": True})

    def _is_public_hosted() -> bool:
        if os.environ.get("RENDER"):
            return True
        if request.headers.get("X-Forwarded-Proto") == "https":
            return True
        host_only = (request.host or "").split(":")[0].lower()
        return bool(
            host_only
            and host_only != "localhost"
            and not host_only.startswith(("127.", "192.168.", "10.", "172."))
        )

    @app.get("/api/network-info")
    def api_network_info():
        port = request.environ.get("SERVER_PORT") or os.environ.get("PORT") or os.environ.get("QUIZ_PORT", "5000")
        ips = get_lan_ips()
        primary_ip = ips[0]
        if _is_public_hosted():
            base_url = request.host_url.rstrip("/")
            return jsonify(
                {
                    "is_hosted": True,
                    "ips": ips,
                    "primary_ip": primary_ip,
                    "port": int(port),
                    "play_url": f"{base_url}/play",
                    "display_url": f"{base_url}/display",
                    "admin_url": f"{base_url}/admin",
                }
            )
        return jsonify(
            {
                "is_hosted": False,
                "ips": ips,
                "primary_ip": primary_ip,
                "port": int(port),
                "play_url": f"http://{primary_ip}:{port}/play",
                "display_url": f"http://{primary_ip}:{port}/display",
                "admin_url": f"http://{primary_ip}:{port}/admin",
            }
        )

    @app.get("/api/qr")
    def api_qr():
        url = request.args.get("url", "").strip()
        if not url:
            if _is_public_hosted():
                url = f"{request.host_url.rstrip('/')}/play"
            else:
                port = request.environ.get("SERVER_PORT") or os.environ.get("PORT") or os.environ.get("QUIZ_PORT", "5000")
                ip = get_lan_ips()[0]
                url = f"http://{ip}:{port}/play"
        qr = qrcode.QRCode(version=1, box_size=8, border=2)
        qr.add_data(url)
        qr.make(fit=True)
        img = qr.make_image(fill_color="#0f172a", back_color="white")
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)
        return send_file(buf, mimetype="image/png")

    # ---------------- Team / Phone Auth ----------------

    @app.get("/api/play/bootstrap")
    def api_play_bootstrap():
        return jsonify(engine.get_state("play"))

    @app.post("/api/play/join")
    def api_play_join():
        body = request.get_json(silent=True) or {}
        try:
            team_id = int(body.get("team_id"))
        except (TypeError, ValueError):
            return jsonify({"ok": False, "error": "Please select a valid team."}), 400
        pin = str(body.get("pin", "")).strip()
        existing_token = body.get("session_token")

        ok, msg, data = db.bind_team_phone(team_id, pin, existing_token, resolved_db)
        if not ok:
            return jsonify({"ok": False, "error": msg}), 403

        broadcast_all_roles()
        return jsonify(
            {
                "ok": True,
                "message": msg,
                "team": {
                    "id": data["team"]["id"],
                    "name": data["team"]["name"],
                    "color": data["team"]["color"],
                    "score": data["team"]["score"],
                },
                "session_token": data["session_token"],
                "state": engine.get_state("play"),
            }
        )

    @app.post("/api/play/reconnect")
    def api_play_reconnect():
        body = request.get_json(silent=True) or {}
        try:
            team_id = int(body.get("team_id"))
        except (TypeError, ValueError):
            return jsonify({"ok": False, "error": "Invalid team id."}), 400
        token = str(body.get("session_token", "")).strip()
        team = db.reconnect_team_token(team_id, token, resolved_db)
        if not team:
            return jsonify({"ok": False, "error": "Session expired or reset by Quiz Master."}), 401
        return jsonify(
            {
                "ok": True,
                "team": {
                    "id": team["id"],
                    "name": team["name"],
                    "color": team["color"],
                    "score": team["score"],
                },
                "state": engine.get_state("play"),
            }
        )

    @app.post("/api/play/buzz")
    def api_play_buzz():
        body = request.get_json(silent=True) or {}
        try:
            team_id = int(body.get("team_id"))
        except (TypeError, ValueError):
            return jsonify({"ok": False, "error": "Invalid team id."}), 400
        token = str(body.get("session_token", "")).strip()
        team = db.reconnect_team_token(team_id, token, resolved_db)
        if not team:
            return jsonify({"ok": False, "error": "Invalid or expired phone session."}), 401

        ok, msg, _ = engine.handle_buzz(team_id)
        status_code = 200 if ok else 409
        return jsonify({"ok": ok, "message": msg}), status_code

    # ---------------- Display Bootstrap ----------------

    @app.get("/api/display/state")
    def api_display_state():
        return jsonify(engine.get_state("display"))

    # ---------------- Admin State & Quiz Controls ----------------

    @app.get("/api/admin/state")
    @require_admin
    def api_admin_state():
        return jsonify({"ok": True, "state": engine.get_state("admin")})

    @app.post("/api/admin/settings")
    @require_admin
    def api_admin_settings():
        body = request.get_json(silent=True) or {}
        db.update_settings(body, resolved_db)
        broadcast_all_roles()
        return jsonify({"ok": True, "state": engine.get_state("admin")})

    @app.post("/api/admin/control/<action>")
    @require_admin
    def api_admin_control(action: str):
        body = request.get_json(silent=True) or {}
        if action == "show_question":
            qid = body.get("question_id")
            ok, msg = engine.show_question(int(qid) if qid is not None else None)
        elif action == "next_question":
            ok, msg = engine.next_question()
        elif action == "open_buzzer":
            ok, msg = engine.open_buzzer()
        elif action == "close_buzzer":
            ok, msg = engine.close_buzzer()
        elif action == "reset_buzzes":
            ok, msg = engine.reset_question_buzzes()
        elif action == "mark_correct":
            tid = body.get("team_id")
            ok, msg = engine.mark_correct(int(tid) if tid is not None else None)
        elif action == "mark_wrong":
            tid = body.get("team_id")
            ok, msg = engine.mark_wrong(int(tid) if tid is not None else None)
        elif action == "reveal_answer":
            ok, msg = engine.reveal_answer()
        elif action == "skip_question":
            ok, msg = engine.skip_question()
        elif action == "idle":
            ok, msg = engine.return_to_idle()
        elif action == "toggle_scoreboard":
            vis = body.get("visible")
            ok, msg = engine.toggle_scoreboard(vis if vis is not None else None)
        elif action == "audio":
            audio_action = str(body.get("audio_action", "play")).strip().lower()
            if audio_action not in ("play", "pause", "replay"):
                return jsonify({"ok": False, "error": "Invalid audio action."}), 400
            q = (
                db.get_question(engine.current_question_id, include_answer=False, db_path=resolved_db)
                if engine.current_question_id
                else None
            )
            if not q or not q.get("audio_url"):
                return jsonify({"ok": False, "error": "Current question has no audio clip."}), 400
            socketio.emit(
                "audio_control",
                {
                    "action": audio_action,
                    "question_id": q["id"],
                    "audio_url": q["audio_url"],
                },
                to="room_display",
            )
            return jsonify({"ok": True, "message": f"TV audio: {audio_action}", "state": engine.get_state("admin")})
        elif action == "undo":
            ok, msg = engine.undo_last()
        elif action == "manual_score":
            tid = int(body.get("team_id"))
            delta = int(body.get("delta"))
            note = str(body.get("note", ""))
            ok, msg = engine.manual_score_adjust(tid, delta, note)
        elif action == "reset_quiz":
            ok, msg = engine.reset_quiz()
        else:
            return jsonify({"ok": False, "error": f"Unknown control action: {action}"}), 400

        return jsonify({"ok": ok, "message": msg, "state": engine.get_state("admin")}), (200 if ok else 400)

    # ---------------- Admin Team Management ----------------

    @app.post("/api/admin/teams/count")
    @require_admin
    def api_admin_set_team_count():
        body = request.get_json(silent=True) or {}
        try:
            count = int(body.get("count", 4))
        except (TypeError, ValueError):
            return jsonify({"ok": False, "error": "Invalid team count."}), 400
        db.set_team_count(count, resolved_db)
        broadcast_all_roles()
        return jsonify({"ok": True, "state": engine.get_state("admin")})

    @app.post("/api/admin/teams")
    @require_admin
    def api_admin_create_team():
        body = request.get_json(silent=True) or {}
        name = str(body.get("name", "")).strip()
        pin = str(body.get("pin", "")).strip()
        if not name or not pin:
            return jsonify({"ok": False, "error": "Team name and PIN are required."}), 400
        db.create_team(name, pin, body.get("color"), resolved_db)
        broadcast_all_roles()
        return jsonify({"ok": True, "state": engine.get_state("admin")})

    @app.put("/api/admin/teams/<int:team_id>")
    @require_admin
    def api_admin_update_team(team_id: int):
        body = request.get_json(silent=True) or {}
        team = db.update_team(team_id, body, resolved_db)
        if not team:
            return jsonify({"ok": False, "error": "Team not found."}), 404
        broadcast_all_roles()
        return jsonify({"ok": True, "state": engine.get_state("admin")})

    @app.delete("/api/admin/teams/<int:team_id>")
    @require_admin
    def api_admin_delete_team(team_id: int):
        if not db.delete_team(team_id, resolved_db):
            return jsonify({"ok": False, "error": "Team not found."}), 404
        broadcast_all_roles()
        return jsonify({"ok": True, "state": engine.get_state("admin")})

    @app.post("/api/admin/teams/<int:team_id>/reset-phone")
    @require_admin
    def api_admin_reset_team_phone(team_id: int):
        if not db.reset_team_session(team_id, resolved_db):
            return jsonify({"ok": False, "error": "Team not found."}), 404
        socketio.emit("force_logout", {"team_id": team_id, "reason": "Session reset by Quiz Master"}, to=f"team_{team_id}")
        broadcast_all_roles()
        return jsonify({"ok": True, "state": engine.get_state("admin")})

    # ---------------- Admin Question Management & Import ----------------

    @app.post("/api/admin/questions")
    @require_admin
    def api_admin_create_question():
        body = request.get_json(silent=True) or {}
        if not str(body.get("question", "")).strip() or not str(body.get("answer", "")).strip():
            return jsonify({"ok": False, "error": "Question text and answer are required."}), 400
        db.create_question(body, resolved_db)
        broadcast_all_roles()
        return jsonify({"ok": True, "state": engine.get_state("admin")})

    @app.put("/api/admin/questions/<int:question_id>")
    @require_admin
    def api_admin_update_question(question_id: int):
        body = request.get_json(silent=True) or {}
        q = db.update_question(question_id, body, resolved_db)
        if not q:
            return jsonify({"ok": False, "error": "Question not found."}), 404
        broadcast_all_roles()
        return jsonify({"ok": True, "state": engine.get_state("admin")})

    @app.delete("/api/admin/questions/<int:question_id>")
    @require_admin
    def api_admin_delete_question(question_id: int):
        if not db.delete_question(question_id, resolved_db):
            return jsonify({"ok": False, "error": "Question not found."}), 404
        broadcast_all_roles()
        return jsonify({"ok": True, "state": engine.get_state("admin")})

    @app.post("/api/admin/questions/clear")
    @require_admin
    def api_admin_clear_questions():
        db.clear_all_questions(resolved_db)
        if engine.current_question_id is not None:
            engine.return_to_idle()
        else:
            broadcast_all_roles()
        return jsonify({"ok": True, "state": engine.get_state("admin")})

    @app.post("/api/admin/questions/import-preview")
    @require_admin
    def api_admin_import_preview():
        if "file" not in request.files:
            return jsonify({"ok": False, "error": "No file uploaded."}), 400
        f = request.files["file"]
        if not f.filename:
            return jsonify({"ok": False, "error": "Empty filename."}), 400
        try:
            result = parse_and_validate_questions(f.filename, f.read())
            return jsonify({"ok": True, **result})
        except ValueError as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400

    @app.post("/api/admin/questions/import-commit")
    @require_admin
    def api_admin_import_commit():
        body = request.get_json(silent=True) or {}
        rows = body.get("rows", [])
        replace_existing = bool(body.get("replace_existing", False))
        if not rows:
            return jsonify({"ok": False, "error": "No valid rows to import."}), 400
        count = db.bulk_insert_questions(rows, replace_existing=replace_existing, db_path=resolved_db)
        if replace_existing:
            engine.return_to_idle()
        else:
            broadcast_all_roles()
        return jsonify({"ok": True, "inserted": count, "state": engine.get_state("admin")})

    @app.get("/api/templates/<fmt>")
    def api_download_template(fmt: str):
        if fmt == "csv":
            path = os.path.join(TEMPLATES_DIR, "questions_template.csv")
            return send_file(path, as_attachment=True, download_name="questions_template.csv")
        if fmt == "xlsx":
            path = os.path.join(TEMPLATES_DIR, "questions_template.xlsx")
            return send_file(path, as_attachment=True, download_name="questions_template.xlsx")
        return jsonify({"ok": False, "error": "Unknown template format."}), 404

    # ---------------- Media Upload & Serving (Images & Audio) ----------------

    @app.post("/api/admin/upload-media")
    @require_admin
    def api_admin_upload_media():
        if "file" not in request.files:
            return jsonify({"ok": False, "error": "No media file uploaded."}), 400
        f = request.files["file"]
        if not f.filename:
            return jsonify({"ok": False, "error": "Empty filename."}), 400
        _, ext = os.path.splitext(f.filename)
        ext = ext.lower()
        if ext in IMAGE_EXTENSIONS:
            media_type = "image"
        elif ext in AUDIO_EXTENSIONS:
            media_type = "audio"
        else:
            return jsonify(
                {
                    "ok": False,
                    "error": "Unsupported file type. Use PNG/JPG/WEBP/GIF/SVG for images or MP3/WAV/OGG/M4A for audio.",
                }
            ), 400

        os.makedirs(UPLOAD_DIR, exist_ok=True)
        filename = f"{media_type}_{uuid.uuid4().hex}{ext}"
        dest = os.path.join(UPLOAD_DIR, filename)
        f.save(dest)
        return jsonify({"ok": True, "url": f"/api/media/{filename}", "media_type": media_type})

    @app.get("/api/media/<path:filename>")
    def api_serve_media(filename: str):
        return send_from_directory(UPLOAD_DIR, filename)

    # ---------------- Full Quiz Backup Export & Restore (.zip) ----------------

    @app.get("/api/admin/export-backup")
    @require_admin
    def api_admin_export_backup():
        payload = db.export_backup_payload(resolved_db)
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("backup.json", json.dumps(payload, ensure_ascii=False, indent=2))
            if os.path.isdir(UPLOAD_DIR):
                for fname in sorted(os.listdir(UPLOAD_DIR)):
                    if fname.startswith("."):
                        continue
                    fpath = os.path.join(UPLOAD_DIR, fname)
                    if os.path.isfile(fpath):
                        zf.write(fpath, arcname=f"uploads/{fname}")

        buf.seek(0)
        stamp = datetime.now().strftime("%Y%m%d-%H%M")
        return send_file(
            buf,
            mimetype="application/zip",
            as_attachment=True,
            download_name=f"wisdom-quiz-backup-{stamp}.zip",
        )

    @app.post("/api/admin/import-backup")
    @require_admin
    def api_admin_import_backup():
        if "file" not in request.files:
            return jsonify({"ok": False, "error": "No backup zip file uploaded."}), 400
        f = request.files["file"]
        if not f.filename or not f.filename.lower().endswith(".zip"):
            return jsonify({"ok": False, "error": "Please upload a .zip backup file."}), 400

        try:
            raw_bytes = f.read()
            with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
                names = zf.namelist()
                if "backup.json" not in names:
                    return jsonify({"ok": False, "error": "Invalid backup zip: backup.json not found."}), 400

                payload = json.loads(zf.read("backup.json").decode("utf-8"))
                # Validate structure before touching DB or files
                if not isinstance(payload, dict) or not isinstance(payload.get("questions"), list) or not isinstance(payload.get("teams"), list):
                    return jsonify({"ok": False, "error": "Invalid backup.json format."}), 400

                allowed_media_exts = IMAGE_EXTENSIONS | AUDIO_EXTENSIONS
                media_entries: list[tuple[str, bytes]] = []
                for name in names:
                    if not name.startswith("uploads/") or name.endswith("/"):
                        continue
                    rel = name[len("uploads/"):]
                    if "/" in rel or "\\" in rel or ".." in rel or not rel:
                        continue
                    _, ext = os.path.splitext(rel)
                    if ext.lower() not in allowed_media_exts:
                        continue
                    media_entries.append((rel, zf.read(name)))

            # Stop any active live question cleanly before restoring
            engine.return_to_idle()

            os.makedirs(UPLOAD_DIR, exist_ok=True)
            for fname, content in media_entries:
                with open(os.path.join(UPLOAD_DIR, fname), "wb") as out_f:
                    out_f.write(content)

            summary = db.import_backup_payload(payload, resolved_db)
            summary["media_files"] = len(media_entries)
            broadcast_all_roles()
            return jsonify({"ok": True, "summary": summary, "state": engine.get_state("admin")})
        except zipfile.BadZipFile:
            return jsonify({"ok": False, "error": "Corrupted or invalid .zip file."}), 400
        except (ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            return jsonify({"ok": False, "error": f"Backup restore failed: {exc}"}), 400

    # ---------------- SocketIO Real-Time Events ----------------

    @socketio.on("join_role")
    def on_join_role(data):
        data = data or {}
        role = data.get("role", "play")
        sid = request.sid

        if role == "admin":
            token = data.get("token", "")
            if token not in admin_tokens:
                emit("auth_error", {"error": "Admin login required."})
                return
            join_room("room_admin")
            sid_meta[sid] = {"role": "admin"}
            emit("state_update", engine.get_state("admin"))
            return

        if role == "display":
            join_room("room_display")
            sid_meta[sid] = {"role": "display"}
            emit("state_update", engine.get_state("display"))
            return

        join_room("room_play")
        team_id = data.get("team_id")
        session_token = data.get("session_token")
        if team_id and session_token:
            team = db.reconnect_team_token(int(team_id), str(session_token), resolved_db)
            if team:
                join_room(f"team_{team['id']}")
                engine.register_team_socket(team["id"], sid)
                sid_meta[sid] = {"role": "play", "team_id": team["id"]}
                broadcast_all_roles()
            else:
                emit("force_logout", {"team_id": team_id, "reason": "Session invalidated."})
                emit("state_update", engine.get_state("play"))
        else:
            sid_meta[sid] = {"role": "play"}
            emit("state_update", engine.get_state("play"))

    @socketio.on("buzz")
    def on_buzz(data):
        data = data or {}
        try:
            team_id = int(data.get("team_id"))
        except (TypeError, ValueError):
            emit("buzz_ack", {"ok": False, "message": "Invalid team."})
            return
        session_token = str(data.get("session_token", "")).strip()
        team = db.reconnect_team_token(team_id, session_token, resolved_db)
        if not team:
            emit("force_logout", {"team_id": team_id, "reason": "Phone session expired."})
            return

        ok, msg, _ = engine.handle_buzz(team_id)
        emit("buzz_ack", {"ok": ok, "message": msg})

    @socketio.on("disconnect")
    def on_disconnect():
        sid = request.sid
        sid_meta.pop(sid, None)
        tid = engine.unregister_socket(sid)
        if tid is not None:
            broadcast_all_roles()

    # ---------------- Background Timer Watcher ----------------

    if start_timer_thread:
        def timer_loop():
            while True:
                time.sleep(0.25)
                if engine.check_timer_expiry():
                    broadcast_all_roles()

        t = threading.Thread(target=timer_loop, daemon=True)
        t.start()

    # ---------------- Serve React SPA ----------------

    @app.route("/", defaults={"path": ""})
    @app.route("/<path:path>")
    def serve_frontend(path: str):
        if path.startswith("api/") or path.startswith("socket.io/"):
            return jsonify({"ok": False, "error": "Not found"}), 404
        if os.path.isdir(FRONTEND_DIST):
            dist_real = os.path.realpath(FRONTEND_DIST)
            if path:
                candidate = os.path.realpath(os.path.join(FRONTEND_DIST, path))
                if candidate.startswith(dist_real + os.sep) and os.path.isfile(candidate):
                    rel_path = os.path.relpath(candidate, dist_real).replace("\\", "/")
                    return send_from_directory(FRONTEND_DIST, rel_path)
            index_file = os.path.join(FRONTEND_DIST, "index.html")
            if os.path.isfile(index_file):
                return send_from_directory(FRONTEND_DIST, "index.html")
        return (
            "<h2>Wisdom Quiz Server Running</h2><p>Frontend build not found yet. Run <code>npm run build</code> inside <code>frontend/</code>.</p>",
            200,
        )

    return app, socketio, engine


if __name__ == "__main__":
    port = int(os.environ.get("PORT") or os.environ.get("QUIZ_PORT") or "5000")
    app, socketio, _ = create_app()
    ips = get_lan_ips()
    print("=" * 60)
    print(" Wisdom The Global World School — Quiz Buzzer System")
    print("=" * 60)
    print(f" Local URLs (Port {port}):")
    for ip in ips:
        print(f"   Admin (Quiz Master): http://{ip}:{port}/admin")
        print(f"   TV Display:          http://{ip}:{port}/display")
        print(f"   Team Phone Buzzer:   http://{ip}:{port}/play")
    print(" Default Admin PIN: 1234 (Changeable in Settings)")
    print("=" * 60)
    socketio.run(app, host="0.0.0.0", port=port, debug=False, allow_unsafe_werkzeug=True)
