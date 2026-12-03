"""Thread-safe real-time quiz state machine and timer coordinator."""

import threading
import time
from typing import Callable

import db


class QuizEngine:
    def __init__(self, db_path: str | None = None):
        self.db_path = db_path
        self._lock = threading.RLock()
        self.phase: str = "IDLE"  # IDLE | QUESTION_SHOWN | BUZZER_OPEN | BUZZED | BUZZER_CLOSED | RESOLVED
        self.current_question_id: int | None = None
        self.round_attempt: int = 1
        self.active_team_id: int | None = None
        self.active_buzz_id: int | None = None
        self.locked_out_team_ids: list[int] = []
        self.answer_revealed: bool = False
        self.answer_time_up: bool = False
        self.scoreboard_visible: bool = False
        self.timer_kind: str | None = None  # 'buzzer' | 'answer' | None
        self.timer_duration: int = 0
        self.timer_end_epoch: float | None = None
        self.last_event: str = "Ready to start quiz"
        self.last_event_type: str = "info"  # info | buzz | correct | wrong | timeout
        self.online_team_sids: dict[int, set[str]] = {}
        self._on_change: Callable[[], None] | None = None

    def set_change_callback(self, callback: Callable[[], None]) -> None:
        self._on_change = callback

    def _emit_change(self) -> None:
        if self._on_change:
            self._on_change()

    def _set_timer(self, kind: str | None, seconds: int = 0) -> None:
        if kind is None or seconds <= 0:
            self.timer_kind = None
            self.timer_duration = 0
            self.timer_end_epoch = None
        else:
            self.timer_kind = kind
            self.timer_duration = int(seconds)
            self.timer_end_epoch = time.time() + int(seconds)

    def register_team_socket(self, team_id: int, sid: str) -> None:
        with self._lock:
            sids = self.online_team_sids.setdefault(team_id, set())
            sids.add(sid)

    def unregister_socket(self, sid: str) -> int | None:
        with self._lock:
            for tid, sids in list(self.online_team_sids.items()):
                if sid in sids:
                    sids.discard(sid)
                    if not sids:
                        del self.online_team_sids[tid]
                    return tid
        return None

    def get_online_team_ids(self) -> set[int]:
        with self._lock:
            return {tid for tid, sids in self.online_team_sids.items() if sids}

    def check_timer_expiry(self) -> bool:
        """Called periodically by background thread; returns True if state changed."""
        with self._lock:
            if self.timer_end_epoch is None:
                return False
            now = time.time()
            if now < self.timer_end_epoch:
                return False

            if self.phase == "BUZZER_OPEN":
                self.phase = "BUZZER_CLOSED"
                self._set_timer(None)
                self.last_event = "Time's up! Buzzer closed."
                self.last_event_type = "timeout"
                return True

            if self.phase == "BUZZED" and not self.answer_time_up:
                self.answer_time_up = True
                self._set_timer(None)
                team = db.get_team_by_id(self.active_team_id, self.db_path) if self.active_team_id else None
                tname = team["name"] if team else "Team"
                self.last_event = f"Answer time's up for {tname}!"
                self.last_event_type = "timeout"
                return True

            self._set_timer(None)
            return False

    def show_question(self, question_id: int | None = None) -> tuple[bool, str]:
        with self._lock:
            if question_id is None:
                questions = db.list_questions(include_answer=True, db_path=self.db_path)
                pending = [q for q in questions if q["status"] == "pending"]
                target = pending[0] if pending else (questions[0] if questions else None)
                if not target:
                    return False, "No questions available. Please add or import questions first."
                question_id = target["id"]
            else:
                target = db.get_question(question_id, include_answer=True, db_path=self.db_path)
                if not target:
                    return False, "Question not found."

            self.current_question_id = question_id
            self.phase = "QUESTION_SHOWN"
            self.round_attempt = 1
            self.active_team_id = None
            self.active_buzz_id = None
            self.locked_out_team_ids = []
            self.answer_revealed = False
            self.answer_time_up = False
            self.scoreboard_visible = False
            self._set_timer(None)
            self.last_event = f"Question #{target['sort_order']} displayed on TV."
            self.last_event_type = "info"
        self._emit_change()
        return True, "Question shown."

    def next_question(self) -> tuple[bool, str]:
        with self._lock:
            questions = db.list_questions(include_answer=True, db_path=self.db_path)
            if not questions:
                return False, "No questions available."
            if self.current_question_id is None:
                return self.show_question(questions[0]["id"])
            ids = [q["id"] for q in questions]
            if self.current_question_id in ids:
                idx = ids.index(self.current_question_id)
                if idx + 1 < len(ids):
                    return self.show_question(ids[idx + 1])
                return False, "Already on the last question."
            return self.show_question(questions[0]["id"])

    def open_buzzer(self) -> tuple[bool, str]:
        with self._lock:
            if self.current_question_id is None:
                return False, "Show a question on TV first."
            settings = db.get_settings(self.db_path)
            teams = [t for t in db.get_teams_with_scores(db_path=self.db_path) if t["is_active"]]
            eligible = [t for t in teams if t["id"] not in self.locked_out_team_ids]
            if not eligible:
                return False, "All teams are locked out for this question. Reset buzzes to allow everyone again."

            self.phase = "BUZZER_OPEN"
            self.active_team_id = None
            self.active_buzz_id = None
            self.answer_time_up = False
            self.scoreboard_visible = False
            self._set_timer("buzzer", settings["buzzer_seconds"])
            self.last_event = "Buzzer is OPEN! Fastest finger first!"
            self.last_event_type = "info"
        self._emit_change()
        return True, "Buzzer opened."

    def close_buzzer(self) -> tuple[bool, str]:
        with self._lock:
            if self.phase not in ("BUZZER_OPEN", "BUZZED"):
                return False, "Buzzer is not currently open."
            self.phase = "BUZZER_CLOSED"
            self.active_team_id = None
            self.active_buzz_id = None
            self.answer_time_up = False
            self._set_timer(None)
            self.last_event = "Buzzer locked by Quiz Master."
            self.last_event_type = "info"
        self._emit_change()
        return True, "Buzzer closed."

    def reset_question_buzzes(self) -> tuple[bool, str]:
        with self._lock:
            if self.current_question_id is None:
                return False, "No active question."
            self.phase = "QUESTION_SHOWN"
            self.active_team_id = None
            self.active_buzz_id = None
            self.locked_out_team_ids = []
            self.answer_time_up = False
            self.round_attempt += 1
            self._set_timer(None)
            self.last_event = "Buzzes reset for current question."
            self.last_event_type = "info"
        self._emit_change()
        return True, "Buzzes reset."

    def handle_buzz(self, team_id: int) -> tuple[bool, str, dict | None]:
        with self._lock:
            if self.phase != "BUZZER_OPEN" or self.current_question_id is None:
                return False, "Buzzer is not open right now.", None
            if team_id in self.locked_out_team_ids:
                return False, "Your team already attempted this question.", None

            team = db.get_team_by_id(team_id, self.db_path)
            if not team or not team["is_active"]:
                return False, "Team is not active.", None

            settings = db.get_settings(self.db_path)
            server_ms = int(time.time() * 1000)
            buzz_id = db.record_buzz(
                question_id=self.current_question_id,
                team_id=team_id,
                round_attempt=self.round_attempt,
                server_ms=server_ms,
                outcome="locked",
                db_path=self.db_path,
            )

            self.phase = "BUZZED"
            self.active_team_id = team_id
            self.active_buzz_id = buzz_id
            self.answer_time_up = False
            self._set_timer("answer", settings["answer_seconds"])
            self.last_event = f"{team['name']} buzzed first!"
            self.last_event_type = "buzz"

        self._emit_change()
        return True, "You buzzed first!", team

    def mark_correct(self, team_id: int | None = None) -> tuple[bool, str]:
        with self._lock:
            target_team_id = team_id or self.active_team_id
            if not target_team_id:
                return False, "No team selected to mark correct."

            team = db.get_team_by_id(target_team_id, self.db_path)
            if not team:
                return False, "Team not found."

            settings = db.get_settings(self.db_path)
            points = settings["correct_points"]

            if self.active_buzz_id:
                db.update_buzz_outcome(self.active_buzz_id, "correct", self.db_path)

            db.add_score_log(
                team_id=target_team_id,
                delta=points,
                reason="correct",
                question_id=self.current_question_id,
                note="Correct answer",
                db_path=self.db_path,
            )

            if self.current_question_id:
                db.set_question_status(self.current_question_id, "asked", self.db_path)

            self.phase = "RESOLVED"
            self.answer_revealed = True
            self.answer_time_up = False
            self._set_timer(None)
            self.last_event = f"CORRECT! {team['name']} gets +{points} pts."
            self.last_event_type = "correct"

        self._emit_change()
        return True, f"Awarded +{points} to {team['name']}."

    def mark_wrong(self, team_id: int | None = None) -> tuple[bool, str]:
        with self._lock:
            target_team_id = team_id or self.active_team_id
            if not target_team_id:
                return False, "No team selected to mark wrong."

            team = db.get_team_by_id(target_team_id, self.db_path)
            if not team:
                return False, "Team not found."

            settings = db.get_settings(self.db_path)
            raw_penalty = settings["wrong_penalty"]
            # Ensure wrong_penalty acts as negative/zero deduction even if user entered positive number?
            # We keep wrong_penalty as configured signed integer (default -1; negative means deduct).
            if raw_penalty > 0:
                raw_penalty = -raw_penalty

            current_score = int(team["score"])
            if settings["allow_negative"]:
                applied_delta = raw_penalty
                note = f"Wrong answer ({raw_penalty})"
            else:
                applied_delta = max(-current_score, raw_penalty) if current_score > 0 else 0
                note = (
                    f"Wrong answer ({raw_penalty}, clamped at 0)"
                    if applied_delta != raw_penalty
                    else f"Wrong answer ({raw_penalty})"
                )

            if self.active_buzz_id:
                db.update_buzz_outcome(self.active_buzz_id, "wrong", self.db_path)

            db.add_score_log(
                team_id=target_team_id,
                delta=applied_delta,
                reason="wrong",
                question_id=self.current_question_id,
                note=note,
                db_path=self.db_path,
            )

            if target_team_id not in self.locked_out_team_ids:
                self.locked_out_team_ids.append(target_team_id)

            self.active_team_id = None
            self.active_buzz_id = None
            self.answer_time_up = False

            active_teams = [t for t in db.get_teams_with_scores(db_path=self.db_path) if t["is_active"]]
            remaining = [t for t in active_teams if t["id"] not in self.locked_out_team_ids]

            if settings["reopen_on_wrong"] and remaining:
                self.round_attempt += 1
                self.phase = "BUZZER_OPEN"
                self._set_timer("buzzer", settings["buzzer_seconds"])
                self.last_event = (
                    f"WRONG! {team['name']} ({applied_delta} pts). Buzzer re-opened for remaining teams!"
                )
            else:
                self.phase = "RESOLVED"
                self._set_timer(None)
                if self.current_question_id:
                    db.set_question_status(self.current_question_id, "asked", self.db_path)
                self.last_event = f"WRONG! {team['name']} ({applied_delta} pts)."

            self.last_event_type = "wrong"

        self._emit_change()
        return True, f"Marked {team['name']} wrong ({applied_delta} pts)."

    def reveal_answer(self) -> tuple[bool, str]:
        with self._lock:
            if self.current_question_id is None:
                return False, "No question is currently shown."
            self.answer_revealed = True
            self.phase = "RESOLVED"
            self._set_timer(None)
            db.set_question_status(self.current_question_id, "asked", self.db_path)
            self.last_event = "Answer revealed on TV."
            self.last_event_type = "info"
        self._emit_change()
        return True, "Answer revealed."

    def skip_question(self) -> tuple[bool, str]:
        with self._lock:
            if self.current_question_id is None:
                return False, "No active question."
            db.set_question_status(self.current_question_id, "skipped", self.db_path)
            self.phase = "RESOLVED"
            self.active_team_id = None
            self.active_buzz_id = None
            self.answer_time_up = False
            self._set_timer(None)
            self.last_event = "Question skipped."
            self.last_event_type = "info"
        self._emit_change()
        return True, "Question skipped."

    def return_to_idle(self) -> tuple[bool, str]:
        with self._lock:
            self.phase = "IDLE"
            self.current_question_id = None
            self.active_team_id = None
            self.active_buzz_id = None
            self.locked_out_team_ids = []
            self.answer_revealed = False
            self.answer_time_up = False
            self.scoreboard_visible = False
            self._set_timer(None)
            self.last_event = "Scoreboard view on TV."
            self.last_event_type = "info"
        self._emit_change()
        return True, "TV set to scoreboard standby."

    def toggle_scoreboard(self, visible: bool | None = None) -> tuple[bool, str]:
        with self._lock:
            self.scoreboard_visible = (not self.scoreboard_visible) if visible is None else bool(visible)
            self.last_event = "Scoreboard opened on TV." if self.scoreboard_visible else "Returned to Question view on TV."
            self.last_event_type = "info"
        self._emit_change()
        return True, self.last_event

    def undo_last(self) -> tuple[bool, str]:
        with self._lock:
            reverted = db.undo_last_score_log(self.db_path)
            if not reverted:
                return False, "Nothing to undo."

            team = db.get_team_by_id(reverted["team_id"], self.db_path)
            tname = team["name"] if team else "Team"

            if reverted["question_id"] and reverted["question_id"] == self.current_question_id:
                if reverted["reason"] == "wrong" and reverted["team_id"] in self.locked_out_team_ids:
                    self.locked_out_team_ids.remove(reverted["team_id"])
                    self.phase = "QUESTION_SHOWN"
                    self.active_team_id = None
                    self.active_buzz_id = None
                    self._set_timer(None)
                elif reverted["reason"] == "correct":
                    self.answer_revealed = False
                    self.phase = "QUESTION_SHOWN"
                    self.active_team_id = None
                    self.active_buzz_id = None
                    self._set_timer(None)
                    db.set_question_status(self.current_question_id, "pending", self.db_path)

            self.last_event = f"Undid {reverted['reason']} ({reverted['delta']:+d} pts) for {tname}."
            self.last_event_type = "info"

        self._emit_change()
        return True, self.last_event

    def manual_score_adjust(self, team_id: int, delta: int, note: str = "") -> tuple[bool, str]:
        with self._lock:
            team = db.get_team_by_id(team_id, self.db_path)
            if not team:
                return False, "Team not found."
            settings = db.get_settings(self.db_path)
            delta = int(delta)
            if not settings["allow_negative"] and team["score"] + delta < 0:
                delta = -int(team["score"])

            db.add_score_log(
                team_id=team_id,
                delta=delta,
                reason="manual",
                question_id=self.current_question_id,
                note=note or "Manual adjustment by Quiz Master",
                db_path=self.db_path,
            )
            self.last_event = f"Manual adjustment: {team['name']} {delta:+d} pts."
            self.last_event_type = "info"
        self._emit_change()
        return True, self.last_event

    def reset_quiz(self) -> tuple[bool, str]:
        with self._lock:
            db.reset_all_scores_and_progress(self.db_path)
            self.phase = "IDLE"
            self.current_question_id = None
            self.round_attempt = 1
            self.active_team_id = None
            self.active_buzz_id = None
            self.locked_out_team_ids = []
            self.answer_revealed = False
            self.answer_time_up = False
            self.scoreboard_visible = False
            self._set_timer(None)
            self.last_event = "Quiz scores and question progress reset."
            self.last_event_type = "info"
        self._emit_change()
        return True, "Quiz reset."

    def get_state(self, role: str = "play") -> dict:
        """Build role-scoped snapshot. NEVER sends answer to 'play' phones."""
        with self._lock:
            online_ids = self.get_online_team_ids()
            settings = db.get_public_settings(self.db_path)
            teams = db.get_teams_with_scores(
                include_sensitive=(role == "admin"),
                online_team_ids=online_ids,
                db_path=self.db_path,
            )

            include_answer = role == "admin" or (role == "display" and self.answer_revealed)
            current_q = None
            if self.current_question_id is not None:
                current_q = db.get_question(
                    self.current_question_id,
                    include_answer=include_answer,
                    db_path=self.db_path,
                )

            active_team = None
            if self.active_team_id is not None:
                for t in teams:
                    if t["id"] == self.active_team_id:
                        active_team = {
                            "id": t["id"],
                            "name": t["name"],
                            "color": t["color"],
                            "score": t["score"],
                        }
                        break

            now = time.time()
            remaining_sec = 0.0
            if self.timer_end_epoch is not None:
                remaining_sec = max(0.0, round(self.timer_end_epoch - now, 2))

            payload = {
                "phase": self.phase,
                "server_time": now,
                "settings": settings,
                "teams": teams,
                "current_question": current_q,
                "active_team": active_team,
                "locked_out_team_ids": list(self.locked_out_team_ids),
                "answer_revealed": self.answer_revealed if role != "play" else False,
                "answer_time_up": self.answer_time_up,
                "scoreboard_visible": self.scoreboard_visible,
                "timer": {
                    "kind": self.timer_kind,
                    "duration": self.timer_duration,
                    "remaining": remaining_sec,
                    "end_epoch": self.timer_end_epoch,
                },
                "last_event": self.last_event,
                "last_event_type": self.last_event_type,
            }

            if role == "admin":
                payload["questions"] = db.list_questions(include_answer=True, db_path=self.db_path)
                payload["score_logs"] = db.get_score_logs(limit=40, db_path=self.db_path)

            return payload
