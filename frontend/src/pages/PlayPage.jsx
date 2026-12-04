import React, { useEffect, useMemo, useRef, useState } from "react";
import { BellRing, Lock, RefreshCw, Volume2, VolumeX, Wifi, WifiOff } from "lucide-react";
import { apiFetch, createQuizSocket, useServerTimer } from "../utils/socket";
import { soundFX } from "../utils/sound";

const LS_TEAM_ID = "wisdom_play_team_id";
const LS_TOKEN = "wisdom_play_session_token";

export default function PlayPage() {
  const [state, setState] = useState(null);
  const [connected, setConnected] = useState(false);
  const [muted, setMuted] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState(() => Number(localStorage.getItem(LS_TEAM_ID)) || null);
  const [sessionToken, setSessionToken] = useState(() => localStorage.getItem(LS_TOKEN) || "");
  const [joinedTeam, setJoinedTeam] = useState(null);
  const [pinInput, setPinInput] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [buzzFeedback, setBuzzFeedback] = useState("");
  const [joining, setJoining] = useState(false);

  const socketRef = useRef(null);
  const prevPhaseRef = useRef(null);
  const remaining = useServerTimer(state?.timer, state?.server_time);

  const isStandalone = useMemo(() => {
    return window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;
  }, []);

  useEffect(() => {
    soundFX.muted = muted;
  }, [muted]);

  // Initial bootstrap + auto reconnect if localStorage has session
  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const boot = await apiFetch("/api/play/bootstrap");
        if (!active) return;
        setState(boot);
        const savedTid = Number(localStorage.getItem(LS_TEAM_ID));
        const savedTok = localStorage.getItem(LS_TOKEN);
        if (savedTid && savedTok) {
          try {
            const res = await apiFetch("/api/play/reconnect", {
              method: "POST",
              body: JSON.stringify({ team_id: savedTid, session_token: savedTok }),
            });
            if (!active) return;
            setJoinedTeam(res.team);
            setSelectedTeamId(res.team.id);
            setSessionToken(savedTok);
            setState(res.state);
          } catch {
            localStorage.removeItem(LS_TEAM_ID);
            localStorage.removeItem(LS_TOKEN);
            setJoinedTeam(null);
            setSessionToken("");
          }
        }
      } catch (err) {
        if (active) setErrorMsg(err.message);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, []);

  // Socket connection & live events
  useEffect(() => {
    const socket = createQuizSocket();
    socketRef.current = socket;

    const emitJoin = () => {
      const tid = Number(localStorage.getItem(LS_TEAM_ID)) || null;
      const tok = localStorage.getItem(LS_TOKEN) || "";
      socket.emit("join_role", { role: "play", team_id: tid, session_token: tok });
    };

    socket.on("connect", () => {
      setConnected(true);
      emitJoin();
    });

    socket.on("disconnect", () => {
      setConnected(false);
    });

    socket.on("state_update", (nextState) => {
      setState(nextState);
      const prev = prevPhaseRef.current;
      if (prev !== nextState.phase) {
        if (nextState.phase === "BUZZER_OPEN") {
          soundFX.playOpen();
          setBuzzFeedback("");
        } else if (nextState.phase === "BUZZED") {
          soundFX.playBuzz();
        }
        prevPhaseRef.current = nextState.phase;
      }
    });

    socket.on("buzz_ack", (payload) => {
      if (payload?.message) {
        setBuzzFeedback(payload.message);
      }
    });

    socket.on("force_logout", (payload) => {
      localStorage.removeItem(LS_TEAM_ID);
      localStorage.removeItem(LS_TOKEN);
      setJoinedTeam(null);
      setSessionToken("");
      setErrorMsg(payload?.reason || "Phone session was reset by Quiz Master.");
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  // Keep joined team's latest score/name synced from state
  const liveTeam = useMemo(() => {
    if (!joinedTeam || !state?.teams) return joinedTeam;
    return state.teams.find((t) => t.id === joinedTeam.id) || joinedTeam;
  }, [joinedTeam, state?.teams]);

  async function handleJoinSubmit(e) {
    e.preventDefault();
    setErrorMsg("");
    if (!selectedTeamId) {
      setErrorMsg("Please select your team first.");
      return;
    }
    if (!pinInput.trim()) {
      setErrorMsg("Please enter your team PIN.");
      return;
    }
    setJoining(true);
    try {
      const res = await apiFetch("/api/play/join", {
        method: "POST",
        body: JSON.stringify({
          team_id: selectedTeamId,
          pin: pinInput.trim(),
          session_token: sessionToken || undefined,
        }),
      });
      localStorage.setItem(LS_TEAM_ID, String(res.team.id));
      localStorage.setItem(LS_TOKEN, res.session_token);
      setJoinedTeam(res.team);
      setSessionToken(res.session_token);
      setState(res.state);
      setPinInput("");
      socketRef.current?.emit("join_role", {
        role: "play",
        team_id: res.team.id,
        session_token: res.session_token,
      });
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setJoining(false);
    }
  }

  function handleBuzz() {
    if (!liveTeam || !sessionToken) return;
    if (navigator.vibrate) {
      navigator.vibrate(90);
    }
    if (socketRef.current?.connected) {
      socketRef.current.emit("buzz", {
        team_id: liveTeam.id,
        session_token: sessionToken,
      });
    } else {
      apiFetch("/api/play/buzz", {
        method: "POST",
        body: JSON.stringify({ team_id: liveTeam.id, session_token: sessionToken }),
      }).catch((err) => setBuzzFeedback(err.message));
    }
  }

  // Not joined yet -> Team Picker & PIN
  if (!liveTeam) {
    const teams = (state?.teams || []).filter((t) => t.is_active);
    return (
      <div className="play-page">
        <div className="card play-join-card">
          <div>
            <span className="badge badge-gold">Wisdom The Global World School</span>
            <h1 style={{ fontSize: "1.5rem", marginTop: "8px" }}>Team Buzzer Login</h1>
            <p style={{ color: "var(--text-muted)", fontSize: "0.9rem", marginTop: "4px" }}>
              Choose your team and enter the PIN given by the Quiz Master.
            </p>
          </div>

          {!isStandalone && (
            <div className="pwa-banner">
              <strong>Tip:</strong> Tap your browser menu and choose <strong>Add to Home screen</strong> for quick app access.
            </div>
          )}

          {errorMsg && (
            <div style={{ padding: "10px 12px", borderRadius: 10, background: "rgba(239,68,68,0.18)", color: "#fca5a5", fontSize: "0.9rem" }}>
              {errorMsg}
            </div>
          )}

          <form onSubmit={handleJoinSubmit} style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <div className="team-select-grid">
              {teams.map((t) => (
                <button
                  type="button"
                  key={t.id}
                  className={`team-choice ${selectedTeamId === t.id ? "selected" : ""}`}
                  style={{ borderLeftWidth: 6, borderLeftColor: t.color }}
                  onClick={() => setSelectedTeamId(t.id)}
                >
                  <span>{t.name}</span>
                  <span style={{ fontSize: "0.75rem", color: t.phone_bound ? "#fcd34d" : "#94a3b8" }}>
                    {t.phone_bound ? "Phone Bound" : "Available"}
                  </span>
                </button>
              ))}
            </div>

            <div>
              <label style={{ display: "block", fontSize: "0.85rem", color: "var(--text-muted)", marginBottom: "6px" }}>
                Team PIN
              </label>
              <input
                type="password"
                inputMode="numeric"
                className="input"
                placeholder="Enter PIN (e.g. 1001)"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
              />
            </div>

            <button type="submit" className="btn btn-primary btn-lg" disabled={joining}>
              {joining ? "Connecting..." : "Connect Team Phone"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const phase = state?.phase || "IDLE";
  const isLockedOut = (state?.locked_out_team_ids || []).includes(liveTeam.id);
  const iBuzzedFirst = phase === "BUZZED" && state?.active_team?.id === liveTeam.id;
  const otherBuzzed = phase === "BUZZED" && state?.active_team?.id !== liveTeam.id;
  const canBuzz = phase === "BUZZER_OPEN" && !isLockedOut;
  const q = state?.current_question;

  let btnClass = "locked";
  let btnTitle = "LOCKED";
  let btnSub = "Wait for Quiz Master";

  if (iBuzzedFirst) {
    btnClass = "won";
    btnTitle = "YOU BUZZED!";
    btnSub = state?.answer_time_up ? "Time's up — Answer now!" : `Speak your answer (${Math.ceil(remaining)}s)`;
  } else if (otherBuzzed) {
    btnClass = "locked";
    btnTitle = "LOCKED";
    btnSub = `${state.active_team?.name || "Another team"} buzzed first`;
  } else if (isLockedOut) {
    btnClass = "lockout";
    btnTitle = "LOCKED OUT";
    btnSub = "Wrong answer on this question";
  } else if (canBuzz) {
    btnClass = "open";
    btnTitle = "BUZZ NOW!";
    btnSub = `${Math.ceil(remaining)}s left`;
  } else if (phase === "QUESTION_SHOWN") {
    btnClass = "locked";
    btnTitle = "GET READY";
    btnSub = "Buzzer will open soon...";
  } else if (phase === "BUZZER_CLOSED" || phase === "RESOLVED") {
    btnClass = "locked";
    btnTitle = "ROUND ENDED";
    btnSub = "Waiting for next question";
  }

  return (
    <div className="play-page">
      <div className="play-topbar" style={{ borderLeft: `6px solid ${liveTeam.color}` }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: "1.1rem" }}>{liveTeam.name}</div>
          <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
            Score: <strong style={{ color: "#fff" }}>{liveTeam.score}</strong> pts
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span className={`badge ${connected ? "badge-green" : "badge-red"}`}>
            {connected ? <Wifi size={12} /> : <WifiOff size={12} />}
            {connected ? "Live" : "Reconnecting"}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setMuted((m) => !m)}
            title={muted ? "Unmute" : "Mute"}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
        </div>
      </div>

      {q ? (
        <div className="play-question-box">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span className="badge badge-blue">{q.category}</span>
            <div style={{ display: "flex", gap: 6 }}>
              {q.image_url && <span className="badge badge-blue">Image</span>}
              {q.audio_url && <span className="badge badge-gold">Listen to Speaker</span>}
              <span className="badge">{q.is_oral ? "Oral Question" : "MCQ"}</span>
            </div>
          </div>
          {q.image_url && (
            <div style={{ marginTop: 10, textAlign: "center" }}>
              <img
                src={q.image_url}
                alt="Question visual clue"
                style={{ maxWidth: "100%", maxHeight: 190, borderRadius: 10, objectFit: "contain", background: "#020617" }}
              />
            </div>
          )}
          <div className="play-question-text">{q.question}</div>
          {!q.is_oral && (
            <div className="play-options-mini">
              {q.option_a && <div><strong>A.</strong> {q.option_a}</div>}
              {q.option_b && <div><strong>B.</strong> {q.option_b}</div>}
              {q.option_c && <div><strong>C.</strong> {q.option_c}</div>}
              {q.option_d && <div><strong>D.</strong> {q.option_d}</div>}
            </div>
          )}
        </div>
      ) : (
        <div className="play-question-box" style={{ textAlign: "center", color: "var(--text-muted)" }}>
          Waiting for Quiz Master to show the next question...
        </div>
      )}

      <div className="buzzer-stage">
        <button
          type="button"
          className={`buzzer-btn ${btnClass}`}
          disabled={!canBuzz}
          onClick={handleBuzz}
        >
          {canBuzz || iBuzzedFirst ? <BellRing size={44} /> : <Lock size={40} />}
          <span>{btnTitle}</span>
          <span style={{ fontSize: "0.85rem", fontWeight: 600, opacity: 0.92 }}>{btnSub}</span>
        </button>

        {buzzFeedback && (
          <div style={{ fontSize: "0.9rem", color: "#fcd34d", fontWeight: 600 }}>{buzzFeedback}</div>
        )}

        {!connected && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => window.location.reload()}
          >
            <RefreshCw size={14} /> Refresh Connection
          </button>
        )}
      </div>
    </div>
  );
}
