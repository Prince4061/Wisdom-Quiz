import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BellOff,
  BellRing,
  Check,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Image as ImageIcon,
  ListChecks,
  LogOut,
  Monitor,
  Music,
  Pause,
  Play,
  Plus,
  QrCode,
  RotateCcw,
  Save,
  Settings as SettingsIcon,
  ShieldCheck,
  SkipForward,
  Smartphone,
  Trash2,
  Undo2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { apiFetch, createQuizSocket, useServerTimer } from "../utils/socket";
import { soundFX } from "../utils/sound";

const SS_ADMIN_TOKEN = "wisdom_admin_token";

export default function AdminPage() {
  const [token, setToken] = useState(() => sessionStorage.getItem(SS_ADMIN_TOKEN) || "");
  const [pinInput, setPinInput] = useState("");
  const [authError, setAuthError] = useState("");
  const [state, setState] = useState(null);
  const [tab, setTab] = useState("live");
  const [toast, setToast] = useState(null);
  const [netInfo, setNetInfo] = useState(null);
  const [selectedIp, setSelectedIp] = useState("");

  // Question form state
  const [editingQ, setEditingQ] = useState(null);
  const [qForm, setQForm] = useState({
    question: "",
    option_a: "",
    option_b: "",
    option_c: "",
    option_d: "",
    answer: "",
    category: "General",
    image_url: "",
    audio_url: "",
  });
  const [uploadingMedia, setUploadingMedia] = useState(false);

  // Import preview state
  const [importPreview, setImportPreview] = useState(null);
  const [replaceOnImport, setReplaceOnImport] = useState(false);

  // Teams state
  const [teamCountInput, setTeamCountInput] = useState(4);
  const [newTeam, setNewTeam] = useState({ name: "", pin: "", color: "#2563EB" });
  const [editingTeamId, setEditingTeamId] = useState(null);
  const [teamDraft, setTeamDraft] = useState({});

  // Manual score adjust
  const [manualAdjust, setManualAdjust] = useState({ team_id: "", delta: 5, note: "" });

  // Settings draft
  const [settingsDraft, setSettingsDraft] = useState(null);
  const [backupBusy, setBackupBusy] = useState(false);

  const socketRef = useRef(null);
  const remaining = useServerTimer(state?.timer, state?.server_time);

  function notify(msg, isError = false) {
    setToast({ msg, isError });
    setTimeout(() => setToast(null), 3500);
  }

  async function adminApi(url, options = {}) {
    return apiFetch(url, {
      ...options,
      headers: {
        "X-Admin-Token": token,
        ...(options.headers || {}),
      },
    });
  }

  // Bootstrap when token exists
  useEffect(() => {
    if (!token) return;
    adminApi("/api/admin/state")
      .then((res) => {
        setState(res.state);
        setSettingsDraft({ ...res.state.settings, admin_pin: "" });
        setTeamCountInput(res.state.teams?.length || 4);
      })
      .catch(() => {
        sessionStorage.removeItem(SS_ADMIN_TOKEN);
        setToken("");
      });

    apiFetch("/api/network-info")
      .then((info) => {
        setNetInfo(info);
        setSelectedIp(info.primary_ip);
      })
      .catch(() => {});
  }, [token]);

  // SocketIO real-time updates
  useEffect(() => {
    if (!token) return;
    const socket = createQuizSocket();
    socketRef.current = socket;

    socket.on("connect", () => {
      socket.emit("join_role", { role: "admin", token });
    });

    socket.on("state_update", (nextState) => {
      setState(nextState);
    });

    socket.on("auth_error", () => {
      sessionStorage.removeItem(SS_ADMIN_TOKEN);
      setToken("");
    });

    return () => socket.disconnect();
  }, [token]);

  async function handleLogin(e) {
    e.preventDefault();
    setAuthError("");
    try {
      const res = await apiFetch("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ pin: pinInput }),
      });
      sessionStorage.setItem(SS_ADMIN_TOKEN, res.token);
      setToken(res.token);
      setState(res.state);
      setSettingsDraft({ ...res.state.settings, admin_pin: "" });
      setPinInput("");
    } catch (err) {
      setAuthError(err.message);
    }
  }

  async function handleLogout() {
    try {
      await adminApi("/api/admin/logout", { method: "POST" });
    } catch {
      // ignore
    }
    sessionStorage.removeItem(SS_ADMIN_TOKEN);
    setToken("");
    setState(null);
  }

  async function runControl(action, payload = {}) {
    try {
      const res = await adminApi(`/api/admin/control/${action}`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setState(res.state);
      if (action === "mark_correct") soundFX.playCorrect();
      if (action === "mark_wrong") soundFX.playWrong();
      if (res.message) notify(res.message);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleSaveQuestion(e) {
    e.preventDefault();
    try {
      if (editingQ) {
        const res = await adminApi(`/api/admin/questions/${editingQ.id}`, {
          method: "PUT",
          body: JSON.stringify(qForm),
        });
        setState(res.state);
        notify("Question updated.");
      } else {
        const res = await adminApi("/api/admin/questions", {
          method: "POST",
          body: JSON.stringify(qForm),
        });
        setState(res.state);
        notify("Question added.");
      }
      setEditingQ(null);
      setQForm({
        question: "",
        option_a: "",
        option_b: "",
        option_c: "",
        option_d: "",
        answer: "",
        category: "General",
        image_url: "",
        audio_url: "",
      });
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleUploadMedia(e, targetField) {
    const file = e.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    setUploadingMedia(true);
    try {
      const res = await adminApi("/api/admin/upload-media", {
        method: "POST",
        body: form,
      });
      setQForm((s) => ({ ...s, [targetField]: res.url }));
      notify(`${res.media_type === "image" ? "Image" : "Audio"} uploaded!`);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setUploadingMedia(false);
      e.target.value = "";
    }
  }

  async function controlTvAudio(audioAction) {
    try {
      const res = await adminApi("/api/admin/control/audio", {
        method: "POST",
        body: JSON.stringify({ audio_action: audioAction }),
      });
      if (res.message) notify(res.message);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleFileSelect(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await adminApi("/api/admin/questions/import-preview", {
        method: "POST",
        body: form,
      });
      setImportPreview(res);
    } catch (err) {
      notify(err.message, true);
    } finally {
      e.target.value = "";
    }
  }

  async function handleConfirmImport() {
    if (!importPreview?.valid_rows?.length) return;
    try {
      const res = await adminApi("/api/admin/questions/import-commit", {
        method: "POST",
        body: JSON.stringify({
          rows: importPreview.valid_rows,
          replace_existing: replaceOnImport,
        }),
      });
      setState(res.state);
      notify(`Imported ${res.inserted} questions!`);
      setImportPreview(null);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleSetTeamCount() {
    try {
      const res = await adminApi("/api/admin/teams/count", {
        method: "POST",
        body: JSON.stringify({ count: teamCountInput }),
      });
      setState(res.state);
      notify(`Team count set to ${teamCountInput}.`);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleCreateTeam(e) {
    e.preventDefault();
    try {
      const res = await adminApi("/api/admin/teams", {
        method: "POST",
        body: JSON.stringify(newTeam),
      });
      setState(res.state);
      setNewTeam({ name: "", pin: "", color: "#2563EB" });
      notify("Team added.");
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleSaveTeamEdit(teamId) {
    try {
      const res = await adminApi(`/api/admin/teams/${teamId}`, {
        method: "PUT",
        body: JSON.stringify(teamDraft),
      });
      setState(res.state);
      setEditingTeamId(null);
      notify("Team updated.");
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    const payload = { ...settingsDraft };
    if (!payload.admin_pin) delete payload.admin_pin;
    try {
      const res = await adminApi("/api/admin/settings", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setState(res.state);
      setSettingsDraft({ ...res.state.settings, admin_pin: "" });
      notify("Settings saved.");
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleExportBackup() {
    setBackupBusy(true);
    try {
      const res = await fetch("/api/admin/export-backup", {
        headers: { "X-Admin-Token": token },
      });
      if (!res.ok) {
        throw new Error(`Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const disposition = res.headers.get("content-disposition") || "";
      const match = disposition.match(/filename="?([^"]+)"?/i);
      a.download = match ? match[1] : "wisdom-quiz-backup.zip";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify("Full quiz backup (.zip) downloaded!");
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleImportBackup(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!window.confirm("Restore backup? This will replace current questions, teams, settings, and restore all saved images/audio.")) {
      e.target.value = "";
      return;
    }
    setBackupBusy(true);
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await adminApi("/api/admin/import-backup", {
        method: "POST",
        body: form,
      });
      setState(res.state);
      setSettingsDraft({ ...res.state.settings, admin_pin: "" });
      setTeamCountInput(res.state.teams?.length || 4);
      const s = res.summary || {};
      notify(`Backup restored! ${s.questions ?? 0} questions, ${s.media_files ?? 0} media files, ${s.teams ?? 0} teams.`);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBackupBusy(false);
      e.target.value = "";
    }
  }

  if (!token) {
    return (
      <div className="home-page">
        <div className="card" style={{ width: "100%", maxWidth: 420 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <ShieldCheck size={28} color="#60a5fa" />
            <div>
              <h1 style={{ fontSize: "1.35rem" }}>Quiz Master Login</h1>
              <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                Wisdom The Global World School
              </div>
            </div>
          </div>

          {authError && (
            <div style={{ padding: "10px 12px", borderRadius: 10, background: "rgba(239,68,68,0.18)", color: "#fca5a5", marginBottom: 12, fontSize: "0.9rem" }}>
              {authError}
            </div>
          )}

          <form onSubmit={handleLogin} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <label style={{ display: "block", fontSize: "0.85rem", color: "var(--text-muted)", marginBottom: 6 }}>
                Admin PIN (default: 1234)
              </label>
              <input
                type="password"
                className="input"
                placeholder="Enter Admin PIN"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                autoFocus
              />
            </div>
            <button type="submit" className="btn btn-primary btn-lg">
              Open Quiz Control Panel
            </button>
          </form>
        </div>
      </div>
    );
  }

  const questions = state?.questions || [];
  const teams = state?.teams || [];
  const q = state?.current_question;
  const phase = state?.phase || "IDLE";
  const isHosted = netInfo?.is_hosted || window.location.protocol === "https:";
  const port = netInfo?.port || window.location.port || 5000;
  const hostIp = selectedIp || netInfo?.primary_ip || window.location.hostname;
  const playUrl = isHosted ? (netInfo?.play_url || `${window.location.origin}/play`) : `http://${hostIp}:${port}/play`;
  const displayUrl = isHosted ? (netInfo?.display_url || `${window.location.origin}/display`) : `http://${hostIp}:${port}/display`;

  return (
    <div className="admin-page">
      <div className="admin-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <ShieldCheck size={24} color="#60a5fa" />
            <h1 style={{ fontSize: "1.25rem", fontWeight: 800 }}>
              {state?.settings?.quiz_title || "Wisdom Quiz Master"}
            </h1>
            <span className="badge badge-blue">{phase}</span>
          </div>
          <div style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginTop: 4 }}>
            {state?.last_event}
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <a href="/display" target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm" style={{ textDecoration: "none" }}>
            <Monitor size={16} /> Open TV Display
          </a>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => runControl("undo")}>
            <Undo2 size={16} /> Undo Last
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleLogout}>
            <LogOut size={16} /> Logout
          </button>
        </div>
      </div>

      {toast && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: 10,
            marginBottom: 14,
            background: toast.isError ? "rgba(239,68,68,0.22)" : "rgba(16,185,129,0.22)",
            border: `1px solid ${toast.isError ? "#ef4444" : "#10b981"}`,
            color: toast.isError ? "#fca5a5" : "#6ee7b7",
            fontWeight: 600,
          }}
        >
          {toast.msg}
        </div>
      )}

      <div className="admin-tabs">
        <button type="button" className={`tab-btn ${tab === "live" ? "active" : ""}`} onClick={() => setTab("live")}>
          <Play size={16} /> Live Control
        </button>
        <button type="button" className={`tab-btn ${tab === "questions" ? "active" : ""}`} onClick={() => setTab("questions")}>
          <ListChecks size={16} /> Questions ({questions.length})
        </button>
        <button type="button" className={`tab-btn ${tab === "teams" ? "active" : ""}`} onClick={() => setTab("teams")}>
          <Users size={16} /> Teams &amp; QR ({teams.length})
        </button>
        <button type="button" className={`tab-btn ${tab === "settings" ? "active" : ""}`} onClick={() => setTab("settings")}>
          <SettingsIcon size={16} /> Settings &amp; Score Log
        </button>
      </div>

      {/* ---------------- TAB 1: LIVE CONTROL ---------------- */}
      {tab === "live" && (
        <div className="admin-live-grid">
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Current Question & Flow Controls */}
            <div className="card">
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 14 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <strong>Active Question</strong>
                  {q && <span className="badge badge-gold">#{q.sort_order} · {q.category}</span>}
                  {q?.is_oral && <span className="badge">Oral</span>}
                </div>

                <select
                  className="input"
                  style={{ width: "auto", minWidth: 220 }}
                  value={q?.id || ""}
                  onChange={(e) => {
                    if (e.target.value) runControl("show_question", { question_id: Number(e.target.value) });
                  }}
                >
                  <option value="">-- Pick Question to Show --</option>
                  {questions.map((item) => (
                    <option key={item.id} value={item.id}>
                      #{item.sort_order} [{item.status}] {item.question.slice(0, 48)}
                    </option>
                  ))}
                </select>
              </div>

              {q ? (
                <div style={{ background: "#0b1222", padding: 16, borderRadius: 12, marginBottom: 16, border: "1px solid var(--border-subtle)" }}>
                  {q.image_url && (
                    <div style={{ marginBottom: 10 }}>
                      <img
                        src={q.image_url}
                        alt="Question media"
                        style={{ maxHeight: 140, maxWidth: "100%", borderRadius: 10, objectFit: "contain", background: "#020617" }}
                      />
                    </div>
                  )}
                  {q.audio_url && (
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 12, padding: "8px 10px", borderRadius: 10, background: "rgba(59,130,246,0.12)", border: "1px solid rgba(59,130,246,0.3)" }}>
                      <Music size={16} color="#93c5fd" />
                      <strong style={{ fontSize: "0.86rem" }}>TV Audio Clue:</strong>
                      <button type="button" className="btn btn-success btn-sm" onClick={() => controlTvAudio("play")}>
                        <Play size={14} /> Play on TV
                      </button>
                      <button type="button" className="btn btn-warning btn-sm" onClick={() => controlTvAudio("pause")}>
                        <Pause size={14} /> Pause TV
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => controlTvAudio("replay")}>
                        <RotateCcw size={14} /> Replay
                      </button>
                      <audio controls src={q.audio_url} style={{ height: 32, maxWidth: 240 }} />
                    </div>
                  )}
                  <div style={{ fontSize: "1.2rem", fontWeight: 700, marginBottom: 10 }}>{q.question}</div>
                  {!q.is_oral && (
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 10, fontSize: "0.92rem" }}>
                      {q.option_a && <div><strong>A:</strong> {q.option_a}</div>}
                      {q.option_b && <div><strong>B:</strong> {q.option_b}</div>}
                      {q.option_c && <div><strong>C:</strong> {q.option_c}</div>}
                      {q.option_d && <div><strong>D:</strong> {q.option_d}</div>}
                    </div>
                  )}
                  <div style={{ padding: "8px 12px", borderRadius: 8, background: "rgba(16,185,129,0.16)", color: "#6ee7b7", fontWeight: 700 }}>
                    Correct Answer (Admin Only): {q.answer}
                  </div>
                </div>
              ) : (
                <div style={{ padding: 24, textAlign: "center", color: "var(--text-muted)", background: "#0b1222", borderRadius: 12, marginBottom: 16 }}>
                  No question on TV yet. Click <strong>Show Question</strong> below to begin!
                </div>
              )}

              {/* Timer indicator */}
              {state?.timer?.kind && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", borderRadius: 10, background: "rgba(59,130,246,0.15)", marginBottom: 14 }}>
                  <span style={{ fontWeight: 700, textTransform: "uppercase", fontSize: "0.85rem" }}>
                    {state.timer.kind === "buzzer" ? "Buzzer Countdown" : "Answer Countdown"}
                  </span>
                  <span style={{ fontSize: "1.35rem", fontWeight: 900 }}>{Math.ceil(remaining)}s</span>
                </div>
              )}

              {/* Primary Buzzer & Question Actions */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                <button type="button" className="btn btn-primary" onClick={() => runControl("show_question")}>
                  <Play size={16} /> Show Next Pending
                </button>
                <button
                  type="button"
                  className="btn btn-success"
                  disabled={!q || phase === "BUZZER_OPEN" || phase === "BUZZED"}
                  onClick={() => runControl("open_buzzer")}
                >
                  <BellRing size={16} /> Open Buzzer
                </button>
                <button
                  type="button"
                  className="btn btn-warning"
                  disabled={phase !== "BUZZER_OPEN" && phase !== "BUZZED"}
                  onClick={() => runControl("close_buzzer")}
                >
                  <BellOff size={16} /> Lock Buzzer
                </button>
                <button type="button" className="btn btn-ghost" disabled={!q} onClick={() => runControl("reset_buzzes")}>
                  <RotateCcw size={16} /> Reset Buzzes
                </button>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 10 }}>
                <button type="button" className="btn btn-ghost btn-sm" disabled={!q} onClick={() => runControl("reveal_answer")}>
                  <Eye size={15} /> Reveal Answer on TV
                </button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={!q} onClick={() => runControl("skip_question")}>
                  <SkipForward size={15} /> Skip Question
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => runControl("next_question")}>
                  Next Question →
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${state?.scoreboard_visible ? "btn-warning" : "btn-ghost"}`}
                  onClick={() => runControl("toggle_scoreboard")}
                >
                  {state?.scoreboard_visible ? "Hide TV Scoreboard" : "Show TV Scoreboard"}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => runControl("idle")}>
                  TV Scoreboard Standby
                </button>
              </div>
            </div>

            {/* Active Buzzer Decision Panel */}
            {state?.active_team && phase === "BUZZED" && (
              <div
                className="card"
                style={{
                  borderColor: state.active_team.color,
                  borderWidth: 2,
                  background: "linear-gradient(135deg, rgba(15,23,42,0.98), rgba(30,41,59,0.92))",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
                  <div>
                    <span className="badge badge-gold">Buzzed First</span>
                    <h2 style={{ fontSize: "1.6rem", marginTop: 6 }}>{state.active_team.name}</h2>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>Answer Timer</div>
                    <div style={{ fontSize: "1.7rem", fontWeight: 900, color: state.answer_time_up ? "#f87171" : "#fcd34d" }}>
                      {state.answer_time_up ? "TIME UP" : `${Math.ceil(remaining)}s`}
                    </div>
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  <button type="button" className="btn btn-success btn-lg" onClick={() => runControl("mark_correct")}>
                    <Check size={20} /> Correct (+{state.settings.correct_points})
                  </button>
                  <button type="button" className="btn btn-danger btn-lg" onClick={() => runControl("mark_wrong")}>
                    <X size={20} /> Wrong ({state.settings.wrong_penalty})
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Live Team Status & Manual Score Adjust */}
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div className="card">
              <h3 style={{ marginBottom: 12 }}>Teams Live Status &amp; Scores</h3>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {teams.map((t) => {
                  const locked = (state?.locked_out_team_ids || []).includes(t.id);
                  const isActive = state?.active_team?.id === t.id && phase === "BUZZED";
                  return (
                    <div
                      key={t.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        padding: "10px 12px",
                        borderRadius: 12,
                        background: isActive ? "rgba(245,158,11,0.18)" : "#0b1222",
                        border: `1px solid ${isActive ? "#f59e0b" : "var(--border-subtle)"}`,
                        borderLeft: `5px solid ${t.color}`,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700 }}>{t.name}</div>
                        <div style={{ display: "flex", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
                          <span className={`badge ${t.online ? "badge-green" : ""}`}>
                            {t.online ? "Online" : "Offline"}
                          </span>
                          {locked && <span className="badge badge-red">Locked Out</span>}
                          <span className="badge">PIN: {t.pin}</span>
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Subtract 1"
                          onClick={() => runControl("manual_score", { team_id: t.id, delta: -1, note: "Quick -1" })}
                        >
                          -1
                        </button>
                        <strong style={{ minWidth: 36, textAlign: "center", fontSize: "1.2rem" }}>{t.score}</strong>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Add 1"
                          onClick={() => runControl("manual_score", { team_id: t.id, delta: 1, note: "Quick +1" })}
                        >
                          +1
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="card">
              <h3 style={{ marginBottom: 10 }}>Manual Score Adjustment</h3>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 90px", gap: 8, marginBottom: 8 }}>
                <select
                  className="input"
                  value={manualAdjust.team_id}
                  onChange={(e) => setManualAdjust((s) => ({ ...s, team_id: e.target.value }))}
                >
                  <option value="">Select Team</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
                <input
                  type="number"
                  className="input"
                  value={manualAdjust.delta}
                  onChange={(e) => setManualAdjust((s) => ({ ...s, delta: Number(e.target.value) }))}
                />
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  type="text"
                  className="input"
                  placeholder="Reason / Note (optional)"
                  value={manualAdjust.note}
                  onChange={(e) => setManualAdjust((s) => ({ ...s, note: e.target.value }))}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!manualAdjust.team_id}
                  onClick={() => {
                    runControl("manual_score", {
                      team_id: Number(manualAdjust.team_id),
                      delta: Number(manualAdjust.delta),
                      note: manualAdjust.note,
                    });
                    setManualAdjust((s) => ({ ...s, note: "" }));
                  }}
                >
                  Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 2: QUESTIONS & IMPORT ---------------- */}
      {tab === "questions" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Import Card */}
          <div className="card">
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div>
                <h3>Import Questions (.xlsx or .csv)</h3>
                <p style={{ fontSize: "0.88rem", color: "var(--text-muted)", marginTop: 4 }}>
                  Leave options A–D empty for Oral questions. For Hindi in Excel CSV, save as <strong>CSV UTF-8</strong>.
                </p>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <a href="/api/templates/xlsx" className="btn btn-ghost btn-sm" style={{ textDecoration: "none" }}>
                  <Download size={15} /> Excel Template (.xlsx)
                </a>
                <a href="/api/templates/csv" className="btn btn-ghost btn-sm" style={{ textDecoration: "none" }}>
                  <FileSpreadsheet size={15} /> CSV Template (.csv)
                </a>
                <label className="btn btn-primary btn-sm" style={{ cursor: "pointer" }}>
                  <Upload size={15} /> Upload &amp; Preview
                  <input type="file" accept=".csv,.xlsx" hidden onChange={handleFileSelect} />
                </label>
                <button type="button" className="btn btn-success btn-sm" disabled={backupBusy} onClick={handleExportBackup}>
                  <Download size={15} /> Export Backup (.zip)
                </button>
                <label className="btn btn-warning btn-sm" style={{ cursor: "pointer" }}>
                  <Upload size={15} /> Restore Backup (.zip)
                  <input type="file" accept=".zip" hidden disabled={backupBusy} onChange={handleImportBackup} />
                </label>
              </div>
            </div>

            {importPreview && (
              <div style={{ marginTop: 16, padding: 14, borderRadius: 12, background: "#0b1222", border: "1px solid var(--border-subtle)" }}>
                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 12 }}>
                  <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <strong>Import Preview</strong>
                    <span className="badge badge-green">{importPreview.valid_count} Valid</span>
                    {importPreview.invalid_count > 0 && (
                      <span className="badge badge-red">
                        <AlertTriangle size={12} /> {importPreview.invalid_count} Invalid (will be skipped)
                      </span>
                    )}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.88rem" }}>
                      <input
                        type="checkbox"
                        checked={replaceOnImport}
                        onChange={(e) => setReplaceOnImport(e.target.checked)}
                      />
                      Replace existing questions
                    </label>
                    <button
                      type="button"
                      className="btn btn-success btn-sm"
                      disabled={importPreview.valid_count === 0}
                      onClick={handleConfirmImport}
                    >
                      <CheckCircle2 size={15} /> Import {importPreview.valid_count} Questions
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setImportPreview(null)}>
                      Cancel
                    </button>
                  </div>
                </div>

                <div className="table-wrap" style={{ maxHeight: 300, overflowY: "auto" }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Row</th>
                        <th>Type</th>
                        <th>Question</th>
                        <th>Answer</th>
                        <th>Category</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importPreview.preview_rows.map((r) => (
                        <tr key={r.row_number} style={{ background: r.is_valid ? "transparent" : "rgba(239,68,68,0.1)" }}>
                          <td>{r.row_number}</td>
                          <td><span className="badge">{r.is_oral ? "Oral" : "MCQ"}</span></td>
                          <td>{r.question || <em>(empty)</em>}</td>
                          <td>{r.answer || <em>(empty)</em>}</td>
                          <td>{r.category}</td>
                          <td>
                            {r.is_valid ? (
                              <span className="badge badge-green">Valid</span>
                            ) : (
                              <span style={{ color: "#fca5a5", fontSize: "0.82rem" }}>{r.errors.join("; ")}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Add / Edit Question Form */}
          <div className="card">
            <h3 style={{ marginBottom: 12 }}>{editingQ ? `Edit Question #${editingQ.sort_order}` : "Add New Question"}</h3>
            <form onSubmit={handleSaveQuestion} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <input
                type="text"
                className="input"
                placeholder="Question text (Hindi or English)"
                value={qForm.question}
                onChange={(e) => setQForm((s) => ({ ...s, question: e.target.value }))}
                required
              />
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
                <input
                  type="text"
                  className="input"
                  placeholder="Option A (optional)"
                  value={qForm.option_a}
                  onChange={(e) => setQForm((s) => ({ ...s, option_a: e.target.value }))}
                />
                <input
                  type="text"
                  className="input"
                  placeholder="Option B (optional)"
                  value={qForm.option_b}
                  onChange={(e) => setQForm((s) => ({ ...s, option_b: e.target.value }))}
                />
                <input
                  type="text"
                  className="input"
                  placeholder="Option C (optional)"
                  value={qForm.option_c}
                  onChange={(e) => setQForm((s) => ({ ...s, option_c: e.target.value }))}
                />
                <input
                  type="text"
                  className="input"
                  placeholder="Option D (optional)"
                  value={qForm.option_d}
                  onChange={(e) => setQForm((s) => ({ ...s, option_d: e.target.value }))}
                />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10 }}>
                <div style={{ padding: 10, borderRadius: 10, background: "#0b1222", border: "1px solid var(--border-subtle)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <span style={{ fontSize: "0.84rem", fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                      <ImageIcon size={15} color="#93c5fd" /> Question Image (Optional)
                    </span>
                    <label className="btn btn-ghost btn-sm" style={{ cursor: "pointer" }}>
                      <Upload size={13} /> {uploadingMedia ? "..." : "Upload Image"}
                      <input type="file" accept="image/*" hidden onChange={(e) => handleUploadMedia(e, "image_url")} />
                    </label>
                  </div>
                  <input
                    type="text"
                    className="input"
                    placeholder="Or paste image URL..."
                    value={qForm.image_url}
                    onChange={(e) => setQForm((s) => ({ ...s, image_url: e.target.value }))}
                  />
                  {qForm.image_url && (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
                      <img src={qForm.image_url} alt="Preview" style={{ height: 54, borderRadius: 8, objectFit: "cover" }} />
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => setQForm((s) => ({ ...s, image_url: "" }))}>
                        <X size={13} /> Remove
                      </button>
                    </div>
                  )}
                </div>

                <div style={{ padding: 10, borderRadius: 10, background: "#0b1222", border: "1px solid var(--border-subtle)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <span style={{ fontSize: "0.84rem", fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                      <Music size={15} color="#6ee7b7" /> Audio Clip (Singer / Actor Guess)
                    </span>
                    <label className="btn btn-ghost btn-sm" style={{ cursor: "pointer" }}>
                      <Upload size={13} /> {uploadingMedia ? "..." : "Upload Audio"}
                      <input type="file" accept="audio/*" hidden onChange={(e) => handleUploadMedia(e, "audio_url")} />
                    </label>
                  </div>
                  <input
                    type="text"
                    className="input"
                    placeholder="Or paste MP3/audio URL..."
                    value={qForm.audio_url}
                    onChange={(e) => setQForm((s) => ({ ...s, audio_url: e.target.value }))}
                  />
                  {qForm.audio_url && (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
                      <audio controls src={qForm.audio_url} style={{ height: 34, flex: 1 }} />
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => setQForm((s) => ({ ...s, audio_url: "" }))}>
                        <X size={13} />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 8 }}>
                <input
                  type="text"
                  className="input"
                  placeholder="Correct Answer (e.g. B or singer/actor name)"
                  value={qForm.answer}
                  onChange={(e) => setQForm((s) => ({ ...s, answer: e.target.value }))}
                  required
                />
                <input
                  type="text"
                  className="input"
                  placeholder="Category (e.g. GK, Bollywood, Music)"
                  value={qForm.category}
                  onChange={(e) => setQForm((s) => ({ ...s, category: e.target.value }))}
                />
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="submit" className="btn btn-primary" disabled={uploadingMedia}>
                    <Plus size={16} /> {editingQ ? "Update" : "Add"}
                  </button>
                  {editingQ && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        setEditingQ(null);
                        setQForm({ question: "", option_a: "", option_b: "", option_c: "", option_d: "", answer: "", category: "General", image_url: "", audio_url: "" });
                      }}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            </form>
          </div>

          {/* Question List */}
          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3>Question Bank ({questions.length})</h3>
              {questions.length > 0 && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    if (!window.confirm("Delete ALL questions?")) return;
                    const res = await adminApi("/api/admin/questions/clear", { method: "POST" });
                    setState(res.state);
                    notify("All questions cleared.");
                  }}
                >
                  <Trash2 size={14} /> Clear All
                </button>
              )}
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Question</th>
                    <th>Answer</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {questions.map((item) => (
                    <tr key={item.id}>
                      <td>{item.sort_order}</td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{item.question}</div>
                        <div style={{ fontSize: "0.78rem", color: "var(--text-muted)", display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 3 }}>
                          <span>{item.is_oral ? "Oral question" : `A: ${item.option_a} | B: ${item.option_b} | C: ${item.option_c} | D: ${item.option_d}`}</span>
                          {item.image_url && <span className="badge badge-blue">Image</span>}
                          {item.audio_url && <span className="badge badge-green">Audio</span>}
                        </div>
                      </td>
                      <td><strong>{item.answer}</strong></td>
                      <td><span className="badge">{item.category}</span></td>
                      <td>
                        <span className={`badge ${item.status === "asked" ? "badge-green" : item.status === "skipped" ? "badge-gold" : "badge-blue"}`}>
                          {item.status}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            title="Show on TV"
                            onClick={() => {
                              runControl("show_question", { question_id: item.id });
                              setTab("live");
                            }}
                          >
                            Show
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              setEditingQ(item);
                              setQForm({
                                question: item.question,
                                option_a: item.option_a,
                                option_b: item.option_b,
                                option_c: item.option_c,
                                option_d: item.option_d,
                                answer: item.answer,
                                category: item.category,
                                image_url: item.image_url || "",
                                audio_url: item.audio_url || "",
                              });
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }}
                          >
                            <Edit3 size={14} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={async () => {
                              const res = await adminApi(`/api/admin/questions/${item.id}`, { method: "DELETE" });
                              setState(res.state);
                              notify("Question deleted.");
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 3: TEAMS & QR CONNECT ---------------- */}
      {tab === "teams" && (
        <div className="admin-live-grid">
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div className="card">
              <h3 style={{ marginBottom: 10 }}>Quick Team Count</h3>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                {[4, 6, 8].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setTeamCountInput(n)}
                  >
                    {n} Teams
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={20}
                  className="input"
                  style={{ width: 90 }}
                  value={teamCountInput}
                  onChange={(e) => setTeamCountInput(Number(e.target.value))}
                />
                <button type="button" className="btn btn-primary btn-sm" onClick={handleSetTeamCount}>
                  Apply Count
                </button>
              </div>
            </div>

            <div className="card">
              <h3 style={{ marginBottom: 12 }}>Manage Teams &amp; PINs</h3>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {teams.map((t) => {
                  const isEditing = editingTeamId === t.id;
                  return (
                    <div
                      key={t.id}
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        background: "#0b1222",
                        border: "1px solid var(--border-subtle)",
                        borderLeft: `5px solid ${t.color}`,
                      }}
                    >
                      {isEditing ? (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                          <input
                            type="text"
                            className="input"
                            style={{ flex: 1, minWidth: 130 }}
                            value={teamDraft.name}
                            onChange={(e) => setTeamDraft((s) => ({ ...s, name: e.target.value }))}
                          />
                          <input
                            type="text"
                            className="input"
                            style={{ width: 100 }}
                            value={teamDraft.pin}
                            onChange={(e) => setTeamDraft((s) => ({ ...s, pin: e.target.value }))}
                          />
                          <input
                            type="color"
                            value={teamDraft.color}
                            onChange={(e) => setTeamDraft((s) => ({ ...s, color: e.target.value }))}
                            style={{ width: 42, height: 38, border: "none", background: "none" }}
                          />
                          <button type="button" className="btn btn-success btn-sm" onClick={() => handleSaveTeamEdit(t.id)}>
                            Save
                          </button>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingTeamId(null)}>
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                          <div>
                            <strong>{t.name}</strong> · <span style={{ color: "#93c5fd" }}>PIN: {t.pin}</span>
                            <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                              <span className={`badge ${t.online ? "badge-green" : ""}`}>
                                {t.online ? "Online" : "Offline"}
                              </span>
                              <span className={`badge ${t.phone_bound ? "badge-gold" : ""}`}>
                                {t.phone_bound ? "Phone Bound" : "Unbound"}
                              </span>
                            </div>
                          </div>
                          <div style={{ display: "flex", gap: 6 }}>
                            {t.phone_bound && (
                              <button
                                type="button"
                                className="btn btn-warning btn-sm"
                                onClick={async () => {
                                  const res = await adminApi(`/api/admin/teams/${t.id}/reset-phone`, { method: "POST" });
                                  setState(res.state);
                                  notify(`Reset phone binding for ${t.name}.`);
                                }}
                              >
                                <Smartphone size={14} /> Reset Phone
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => {
                                setEditingTeamId(t.id);
                                setTeamDraft({ name: t.name, pin: t.pin, color: t.color });
                              }}
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={async () => {
                                const res = await adminApi(`/api/admin/teams/${t.id}`, { method: "DELETE" });
                                setState(res.state);
                                notify("Team deleted.");
                              }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <form onSubmit={handleCreateTeam} style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
                <input
                  type="text"
                  className="input"
                  style={{ flex: 1, minWidth: 140 }}
                  placeholder="New Team Name"
                  value={newTeam.name}
                  onChange={(e) => setNewTeam((s) => ({ ...s, name: e.target.value }))}
                  required
                />
                <input
                  type="text"
                  className="input"
                  style={{ width: 110 }}
                  placeholder="PIN"
                  value={newTeam.pin}
                  onChange={(e) => setNewTeam((s) => ({ ...s, pin: e.target.value }))}
                  required
                />
                <input
                  type="color"
                  value={newTeam.color}
                  onChange={(e) => setNewTeam((s) => ({ ...s, color: e.target.value }))}
                  style={{ width: 42, height: 38, border: "none", background: "none" }}
                />
                <button type="submit" className="btn btn-primary btn-sm">
                  <Plus size={15} /> Add Team
                </button>
              </form>
            </div>
          </div>

          {/* QR Code Connection Panel */}
          <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <QrCode size={22} color="#60a5fa" />
              <h3>Team Phone QR Code</h3>
            </div>
            <p style={{ fontSize: "0.88rem", color: "var(--text-muted)" }}>
              Teams scan this QR code on the same school Wi-Fi to open <code>/play</code> and install the PWA shortcut.
            </p>

            {!isHosted && netInfo?.ips?.length > 1 && (
              <div>
                <label style={{ fontSize: "0.8rem", color: "var(--text-muted)", display: "block", marginBottom: 4 }}>
                  Select Wi-Fi IP Address
                </label>
                <select className="input" value={hostIp} onChange={(e) => setSelectedIp(e.target.value)}>
                  {netInfo.ips.map((ip) => (
                    <option key={ip} value={ip}>{ip}</option>
                  ))}
                </select>
              </div>
            )}

            <div style={{ textAlign: "center", padding: 14, background: "#0b1222", borderRadius: 14 }}>
              <img
                src={`/api/qr?url=${encodeURIComponent(playUrl)}`}
                alt="Team Play QR"
                style={{ width: 210, height: 210, borderRadius: 12, background: "#fff", padding: 8 }}
              />
              <div style={{ marginTop: 10, fontSize: "0.9rem", color: "#93c5fd", wordBreak: "break-all" }}>
                <strong>Phone URL:</strong> {playUrl}
              </div>
              <div style={{ marginTop: 4, fontSize: "0.85rem", color: "#6ee7b7", wordBreak: "break-all" }}>
                <strong>TV Display URL:</strong> {displayUrl}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 4: SETTINGS & SCORE LOG ---------------- */}
      {tab === "settings" && settingsDraft && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="card" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 14, borderColor: "rgba(59,130,246,0.45)" }}>
            <div>
              <h3>Full Quiz Backup &amp; Restore (.zip — For Render Restarts)</h3>
              <p style={{ fontSize: "0.88rem", color: "var(--text-muted)", marginTop: 4 }}>
                Exports database (questions, teams, scores, settings) + all uploaded images &amp; audio clips into one <code>.zip</code> file. Import it after a Render restart to restore everything identically.
              </p>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <button type="button" className="btn btn-success" disabled={backupBusy} onClick={handleExportBackup}>
                <Download size={16} /> {backupBusy ? "Working..." : "Export Full Backup (.zip)"}
              </button>
              <label className="btn btn-primary" style={{ cursor: "pointer" }}>
                <Upload size={16} /> Restore Backup (.zip)
                <input type="file" accept=".zip" hidden disabled={backupBusy} onChange={handleImportBackup} />
              </label>
            </div>
          </div>

          <div className="admin-live-grid">
            <div className="card">
            <h3 style={{ marginBottom: 14 }}>Quiz Rules &amp; Scoring Settings</h3>
            <form onSubmit={handleSaveSettings} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <label style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>Quiz / School Title</label>
                <input
                  type="text"
                  className="input"
                  value={settingsDraft.quiz_title}
                  onChange={(e) => setSettingsDraft((s) => ({ ...s, quiz_title: e.target.value }))}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div>
                  <label style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>Correct Answer Points</label>
                  <input
                    type="number"
                    className="input"
                    value={settingsDraft.correct_points}
                    onChange={(e) => setSettingsDraft((s) => ({ ...s, correct_points: Number(e.target.value) }))}
                  />
                </div>
                <div>
                  <label style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>Wrong Penalty (e.g. -1 or 0)</label>
                  <input
                    type="number"
                    className="input"
                    value={settingsDraft.wrong_penalty}
                    onChange={(e) => setSettingsDraft((s) => ({ ...s, wrong_penalty: Number(e.target.value) }))}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div>
                  <label style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>Buzzer Timer (seconds)</label>
                  <input
                    type="number"
                    min={3}
                    className="input"
                    value={settingsDraft.buzzer_seconds}
                    onChange={(e) => setSettingsDraft((s) => ({ ...s, buzzer_seconds: Number(e.target.value) }))}
                  />
                </div>
                <div>
                  <label style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>Answer Timer (seconds)</label>
                  <input
                    type="number"
                    min={3}
                    className="input"
                    value={settingsDraft.answer_seconds}
                    onChange={(e) => setSettingsDraft((s) => ({ ...s, answer_seconds: Number(e.target.value) }))}
                  />
                </div>
              </div>

              <label style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <input
                  type="checkbox"
                  checked={!!settingsDraft.reopen_on_wrong}
                  onChange={(e) => setSettingsDraft((s) => ({ ...s, reopen_on_wrong: e.target.checked }))}
                />
                Re-open buzzer for remaining teams after wrong answer
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <input
                  type="checkbox"
                  checked={!!settingsDraft.allow_negative}
                  onChange={(e) => setSettingsDraft((s) => ({ ...s, allow_negative: e.target.checked }))}
                />
                Allow total team score to go negative (below 0)
              </label>

              <div>
                <label style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>New Admin PIN (leave blank to keep current)</label>
                <input
                  type="password"
                  className="input"
                  placeholder="Optional new Admin PIN"
                  value={settingsDraft.admin_pin || ""}
                  onChange={(e) => setSettingsDraft((s) => ({ ...s, admin_pin: e.target.value }))}
                />
              </div>

              <div style={{ display: "flex", gap: 10, marginTop: 6 }}>
                <button type="submit" className="btn btn-primary">
                  <Save size={16} /> Save Settings
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    if (window.confirm("Reset all team scores and question statuses to 0 / pending?")) {
                      runControl("reset_quiz");
                    }
                  }}
                >
                  <RotateCcw size={16} /> Reset Quiz Scores &amp; Progress
                </button>
              </div>
            </form>
          </div>

          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3>Score History (Audit &amp; Undo)</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => runControl("undo")}>
                <Undo2 size={15} /> Undo Last
              </button>
            </div>

            <div className="table-wrap" style={{ maxHeight: 420, overflowY: "auto" }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Team</th>
                    <th>Delta</th>
                    <th>Reason</th>
                    <th>Note</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(state?.score_logs || []).map((log) => (
                    <tr key={log.id} style={{ opacity: log.reverted ? 0.45 : 1 }}>
                      <td><strong>{log.team_name}</strong></td>
                      <td style={{ color: log.delta >= 0 ? "#6ee7b7" : "#fca5a5", fontWeight: 700 }}>
                        {log.delta >= 0 ? `+${log.delta}` : log.delta}
                      </td>
                      <td>{log.reason}</td>
                      <td>{log.note}</td>
                      <td>{log.reverted ? <span className="badge">Reverted</span> : <span className="badge badge-green">Active</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          </div>
        </div>
      )}
    </div>
  );
}
