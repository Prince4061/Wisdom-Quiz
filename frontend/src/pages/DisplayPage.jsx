import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Award,
  BellRing,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Maximize2,
  Mic,
  Music,
  Pause,
  Play,
  RotateCcw,
  Trophy,
  Volume2,
  VolumeX,
} from "lucide-react";
import { apiFetch, createQuizSocket, useServerTimer } from "../utils/socket";
import { soundFX } from "../utils/sound";

export default function DisplayPage() {
  const [state, setState] = useState(null);
  const [muted, setMuted] = useState(false);
  const [musicOn, setMusicOn] = useState(true);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [showScoreboard, setShowScoreboard] = useState(false);
  const [playUrl, setPlayUrl] = useState("");
  const [clipPlaying, setClipPlaying] = useState(false);
  const audioRef = useRef(null);
  const prevEventRef = useRef("");
  const prevRevealRef = useRef(false);
  const prevSecRef = useRef(null);
  const prevServerScoreboardRef = useRef(false);

  const remaining = useServerTimer(state?.timer, state?.server_time);

  useEffect(() => {
    soundFX.muted = muted;
  }, [muted]);

  // Unlock Web Audio on first user interaction and auto-start music if enabled
  useEffect(() => {
    const handleFirstInteraction = (e) => {
      if (e.target?.closest?.("[data-music-toggle]")) return;
      soundFX.unlock();
      setAudioUnlocked(true);
      if (musicOn && !soundFX.musicEnabled) {
        soundFX.startMusic();
      }
      window.removeEventListener("pointerdown", handleFirstInteraction);
      window.removeEventListener("keydown", handleFirstInteraction);
    };
    window.addEventListener("pointerdown", handleFirstInteraction);
    window.addEventListener("keydown", handleFirstInteraction);
    return () => {
      window.removeEventListener("pointerdown", handleFirstInteraction);
      window.removeEventListener("keydown", handleFirstInteraction);
    };
  }, [musicOn]);

  // Keep music mode synced with quiz tension
  useEffect(() => {
    const phase = state?.phase;
    soundFX.setMusicMode(phase === "BUZZER_OPEN" || phase === "BUZZED" ? "tension" : "ambient");
  }, [state?.phase]);

  // Clean up music on unmount
  useEffect(() => {
    return () => {
      soundFX.stopMusic();
    };
  }, []);

  useEffect(() => {
    apiFetch("/api/display/state").then(setState).catch(() => {});
    apiFetch("/api/network-info")
      .then((d) => setPlayUrl(d.play_url))
      .catch(() => {});

    const socket = createQuizSocket();
    socket.on("connect", () => {
      socket.emit("join_role", { role: "display" });
    });
    socket.on("state_update", (nextState) => {
      setState(nextState);

      if (typeof nextState.scoreboard_visible === "boolean") {
        if (nextState.scoreboard_visible !== prevServerScoreboardRef.current) {
          prevServerScoreboardRef.current = nextState.scoreboard_visible;
          setShowScoreboard(nextState.scoreboard_visible);
          if (nextState.scoreboard_visible) {
            soundFX.playScoreboardFanfare();
          }
        }
      }

      const newlyRevealed = Boolean(nextState.answer_revealed) && !prevRevealRef.current;
      prevRevealRef.current = Boolean(nextState.answer_revealed);

      if (nextState.last_event !== prevEventRef.current) {
        prevEventRef.current = nextState.last_event;
        if (nextState.last_event_type === "buzz") soundFX.playBuzz();
        else if (nextState.last_event_type === "correct") soundFX.playCorrect();
        else if (nextState.last_event_type === "wrong") soundFX.playWrong();
        else if (nextState.last_event_type === "timeout") soundFX.playTimeout();
        else if (nextState.phase === "BUZZER_OPEN") soundFX.playOpen();
        else if (newlyRevealed) soundFX.playCorrect();
      } else if (newlyRevealed) {
        soundFX.playCorrect();
      }
    });
    socket.on("audio_control", (payload) => {
      const el = audioRef.current;
      if (!el || !payload?.action) return;
      soundFX.unlock();
      if (payload.action === "play") {
        soundFX.stopMusic();
        el.play().catch(() => {});
      } else if (payload.action === "pause") {
        el.pause();
      } else if (payload.action === "replay") {
        soundFX.stopMusic();
        el.currentTime = 0;
        el.play().catch(() => {});
      }
    });

    return () => socket.disconnect();
  }, []);

  // Reset audio clip when question changes
  useEffect(() => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    setClipPlaying(false);
  }, [state?.current_question?.id]);

  // Pause question audio clip automatically when a team buzzes
  useEffect(() => {
    if (state?.phase === "BUZZED" && audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }
  }, [state?.phase]);

  // Last 3 seconds tick
  useEffect(() => {
    const ceil = Math.ceil(remaining);
    if (state?.timer?.kind && ceil > 0 && ceil <= 3 && prevSecRef.current !== ceil) {
      soundFX.playTick();
    }
    prevSecRef.current = ceil;
  }, [remaining, state?.timer?.kind]);

  const sortedTeams = useMemo(() => {
    const teams = state?.teams ? [...state.teams] : [];
    return teams.sort((a, b) => b.score - a.score || a.sort_order - b.sort_order);
  }, [state?.teams]);

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  function toggleMusic() {
    soundFX.unlock();
    if (!audioUnlocked) {
      setAudioUnlocked(true);
      soundFX.startMusic();
      setMusicOn(true);
      return;
    }
    if (musicOn) {
      soundFX.stopMusic();
      setMusicOn(false);
    } else {
      soundFX.startMusic();
      setMusicOn(true);
    }
  }

  function handleToggleScoreboard() {
    soundFX.unlock();
    setAudioUnlocked(true);
    setShowScoreboard((prev) => {
      const next = !prev;
      if (next) soundFX.playScoreboardFanfare();
      return next;
    });
  }

  const q = state?.current_question;
  const phase = state?.phase || "IDLE";
  const timer = state?.timer;
  const timerPct = timer?.duration ? Math.max(0, Math.min(100, (remaining / timer.duration) * 100)) : 0;
  const urgent = timer?.kind && remaining <= 4;

  // Helper to check if a given option letter (A/B/C/D) is the correct answer
  const isOptionCorrect = (letter, val) => {
    if (!state?.answer_revealed || !q?.answer) return false;
    const ans = q.answer.trim().toUpperCase();
    return ans === letter || ans === String(val || "").trim().toUpperCase();
  };

  return (
    <div className="display-page">
      <div className="display-header">
        <div className="display-brand">
          <Award size={30} color="#f59e0b" />
          <div>
            <h1>{state?.settings?.quiz_title || "Wisdom The Global World School — Quiz"}</h1>
            <div style={{ fontSize: "0.88rem", color: "var(--text-muted)" }}>
              {state?.last_event || "Live Quiz Arena"}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          {phase === "BUZZER_OPEN" && <span className="badge badge-green">Buzzer Open</span>}
          {phase === "BUZZED" && <span className="badge badge-gold">Team Buzzed!</span>}
          {phase === "QUESTION_SHOWN" && <span className="badge badge-blue">Get Ready</span>}

          <button
            type="button"
            className={`btn btn-sm ${showScoreboard ? "btn-warning" : "btn-primary"}`}
            onClick={handleToggleScoreboard}
          >
            {showScoreboard ? (
              <>
                <ArrowLeft size={16} /> Back to Question
              </>
            ) : (
              <>
                <Trophy size={16} /> Scoreboard
              </>
            )}
          </button>

          <button
            type="button"
            data-music-toggle="1"
            className={`btn btn-sm ${musicOn ? "btn-success" : "btn-ghost"}`}
            onClick={toggleMusic}
            title="Toggle Quiz Background Music"
          >
            <Music size={16} /> {musicOn ? (audioUnlocked ? "Music: ON" : "Tap for Music") : "Music: OFF"}
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              soundFX.unlock();
              setAudioUnlocked(true);
              setMuted((m) => !m);
            }}
            title={muted ? "Unmute Sound Effects" : "Mute Sound Effects"}
          >
            {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>

          <button type="button" className="btn btn-ghost btn-sm" onClick={toggleFullscreen} title="Fullscreen">
            <Maximize2 size={18} />
          </button>
        </div>
      </div>

      <div className="display-body">
        {showScoreboard ? (
          <div className="display-scoreboard-panel">
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <Trophy size={32} color="#f59e0b" />
                <div>
                  <h2 style={{ fontSize: "clamp(1.5rem, 2.8vw, 2.2rem)", fontWeight: 900 }}>
                    Team Scoreboard
                  </h2>
                  <div style={{ color: "var(--text-muted)", fontSize: "0.95rem" }}>
                    Correct: +{state?.settings?.correct_points ?? 10} pts · Wrong: {state?.settings?.wrong_penalty ?? -1} pts
                  </div>
                </div>
              </div>

              <button type="button" className="btn btn-primary" onClick={handleToggleScoreboard}>
                <ArrowLeft size={18} /> Back to Question
              </button>
            </div>

            <div className="scoreboard-grid">
              {sortedTeams.map((team, idx) => {
                const isBuzzing = state?.active_team?.id === team.id && phase === "BUZZED";
                const isLockedOut = (state?.locked_out_team_ids || []).includes(team.id);
                return (
                  <div
                    key={team.id}
                    className={`score-row ${idx === 0 && team.score > 0 ? "leader" : ""} ${isBuzzing ? "active-buzz" : ""} ${isLockedOut ? "locked-out" : ""}`}
                    style={{ borderLeft: `8px solid ${team.color}` }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
                      <span
                        style={{
                          width: 42,
                          height: 42,
                          borderRadius: "12px",
                          background: idx === 0 ? "rgba(245, 158, 11, 0.25)" : "rgba(255,255,255,0.08)",
                          color: idx === 0 ? "#fcd34d" : "#cbd5e1",
                          display: "grid",
                          placeItems: "center",
                          fontWeight: 900,
                          fontSize: "1.2rem",
                        }}
                      >
                        #{idx + 1}
                      </span>
                      <div>
                        <div style={{ fontWeight: 800, fontSize: "1.45rem" }}>{team.name}</div>
                        <div style={{ fontSize: "0.86rem", color: "var(--text-muted)", marginTop: 2 }}>
                          {isBuzzing
                            ? "Answering now..."
                            : isLockedOut
                            ? "Locked out on current question"
                            : team.online
                            ? "Phone Connected"
                            : "Phone Offline"}
                        </div>
                      </div>
                    </div>
                    <div className="score-value">
                      {team.score} <span style={{ fontSize: "0.95rem", fontWeight: 600, color: "var(--text-muted)" }}>pts</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="display-stage">
            {!q || phase === "IDLE" ? (
              <div style={{ margin: "auto", textAlign: "center", maxWidth: "680px" }}>
                <span className="badge badge-gold" style={{ marginBottom: "14px" }}>
                  Welcome Students &amp; Audience
                </span>
                <h2 style={{ fontSize: "clamp(2rem, 4vw, 3.3rem)", marginBottom: "12px" }}>
                  Ready for the Quiz!
                </h2>
                <p style={{ color: "var(--text-muted)", fontSize: "1.15rem", marginBottom: "22px" }}>
                  Quiz Master will show the question shortly. Teams can scan the QR code to join the buzzer.
                </p>
                {playUrl && (
                  <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: "10px", background: "rgba(255,255,255,0.04)", padding: "18px 24px", borderRadius: "18px", border: "1px solid var(--border-subtle)" }}>
                    <img
                      src={`/api/qr?url=${encodeURIComponent(playUrl)}`}
                      alt="Join QR"
                      style={{ width: 165, height: 165, borderRadius: 12, background: "#fff", padding: 6 }}
                    />
                    <code style={{ color: "#93c5fd", fontSize: "1rem" }}>{playUrl}</code>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
                    <span className="badge badge-blue" style={{ fontSize: "0.92rem", padding: "6px 14px" }}>
                      Question #{q.sort_order}
                    </span>
                    <span className="badge badge-gold" style={{ fontSize: "0.92rem", padding: "6px 14px" }}>
                      {q.category}
                    </span>
                    {q.is_oral && (
                      <span className="badge" style={{ fontSize: "0.92rem", padding: "6px 14px" }}>
                        <Mic size={14} /> Oral Question
                      </span>
                    )}
                    {q.image_url && (
                      <span className="badge badge-blue" style={{ fontSize: "0.92rem", padding: "6px 14px" }}>
                        <ImageIcon size={14} /> Visual Clue
                      </span>
                    )}
                    {q.audio_url && (
                      <span className="badge badge-green" style={{ fontSize: "0.92rem", padding: "6px 14px" }}>
                        <Music size={14} /> Audio Clue
                      </span>
                    )}
                  </div>
                  {timer?.kind && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "10px",
                        fontSize: "2.1rem",
                        fontWeight: 900,
                        color: urgent ? "#f87171" : "#6ee7b7",
                      }}
                    >
                      <Clock size={28} />
                      <span>{Math.ceil(remaining)}s</span>
                    </div>
                  )}
                </div>

                {timer?.kind && (
                  <div className="timer-bar-track" style={{ height: 12 }}>
                    <div
                      className="timer-bar-fill"
                      style={{
                        width: `${timerPct}%`,
                        background: urgent ? "#ef4444" : timer.kind === "answer" ? "#f59e0b" : "#10b981",
                      }}
                    />
                  </div>
                )}

                {/* KBC Neon Hexagonal Question + Media Clues + 2x2 Options Stage */}
                <div className="kbc-stage-center">
                  {(q.image_url || q.audio_url) && (
                    <div className="kbc-media-row">
                      {q.image_url && (
                        <div className="kbc-media-frame">
                          <img src={q.image_url} alt="Question visual clue" />
                        </div>
                      )}

                      {q.audio_url && (
                        <div className="kbc-audio-bar">
                          <audio
                            ref={audioRef}
                            src={q.audio_url}
                            onPlay={() => {
                              setClipPlaying(true);
                              soundFX.stopMusic();
                            }}
                            onPause={() => {
                              setClipPlaying(false);
                              if (musicOn && audioUnlocked) {
                                soundFX.startMusic();
                              }
                            }}
                            onEnded={() => {
                              setClipPlaying(false);
                              if (musicOn && audioUnlocked) {
                                soundFX.startMusic();
                              }
                            }}
                          />
                          <div className={`audio-eq ${clipPlaying ? "playing" : ""}`}>
                            <span />
                            <span />
                            <span />
                            <span />
                          </div>
                          <div style={{ fontWeight: 700, fontSize: "1rem", color: "#e2e8f0" }}>
                            {clipPlaying ? "Playing Audio Clue..." : "Audio Clue Ready"}
                          </div>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => {
                              const el = audioRef.current;
                              if (!el) return;
                              soundFX.unlock();
                              setAudioUnlocked(true);
                              if (el.paused) {
                                el.play().catch(() => {});
                              } else {
                                el.pause();
                              }
                            }}
                          >
                            {clipPlaying ? <Pause size={15} /> : <Play size={15} />}
                            {clipPlaying ? "Pause" : "Play"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              const el = audioRef.current;
                              if (!el) return;
                              soundFX.unlock();
                              setAudioUnlocked(true);
                              el.currentTime = 0;
                              el.play().catch(() => {});
                            }}
                            title="Replay Audio"
                          >
                            <RotateCcw size={15} />
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="kbc-row-line">
                    <div className="kbc-hex-wrap">
                      <div className="kbc-hex-border">
                        <div className="kbc-hex-inner">
                          <div className="display-question-text">{q.question}</div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {!q.is_oral ? (
                    <div className="display-options-grid">
                      {["A", "B", "C", "D"].map((letter) => {
                        const val = q[`option_${letter.toLowerCase()}`];
                        if (!val) return null;
                        const correct = isOptionCorrect(letter, val);
                        return (
                          <div key={letter} className="kbc-row-line">
                            <div className={`kbc-hex-wrap option-box ${correct ? "correct" : ""}`}>
                              <div className="kbc-hex-border">
                                <div className="kbc-option-inner">
                                  <span className="display-opt-letter">{letter}.</span>
                                  <span>{val}</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    state?.answer_revealed &&
                    q.answer && (
                      <div className="kbc-row-line">
                        <div className="kbc-hex-wrap correct">
                          <div className="kbc-hex-border">
                            <div className="kbc-hex-inner" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 14 }}>
                              <CheckCircle2 size={32} color="#fef08a" />
                              <span style={{ fontSize: "clamp(1.4rem, 2.6vw, 2.2rem)", fontWeight: 900, color: "#fff" }}>
                                Answer: {q.answer}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  )}
                </div>

                {state?.active_team && phase === "BUZZED" && (
                  <div
                    className="display-buzz-banner"
                    style={{ background: state.active_team.color || "#2563eb" }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
                      <BellRing size={38} />
                      <div>
                        <div style={{ fontSize: "0.92rem", fontWeight: 700, opacity: 0.9, textTransform: "uppercase" }}>
                          First Buzz!
                        </div>
                        <div style={{ fontSize: "clamp(1.6rem, 3vw, 2.5rem)", fontWeight: 900 }}>
                          {state.active_team.name}
                        </div>
                      </div>
                    </div>
                    <div style={{ fontSize: "1.7rem", fontWeight: 900 }}>
                      {state.answer_time_up ? "TIME'S UP!" : `${Math.ceil(remaining)}s`}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
