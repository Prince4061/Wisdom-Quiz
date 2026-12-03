import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Monitor, ShieldCheck, Smartphone, Sparkles, Wifi } from "lucide-react";
import { apiFetch } from "../utils/socket";

export default function HomePage() {
  const [netInfo, setNetInfo] = useState(null);

  useEffect(() => {
    apiFetch("/api/network-info")
      .then(setNetInfo)
      .catch(() => {});
  }, []);

  const playUrl = netInfo?.play_url || `${window.location.origin}/play`;

  return (
    <div className="home-page">
      <div className="home-header">
        <div className="home-school-pill">
          <Sparkles size={16} /> Wisdom The Global World School
        </div>
        <h1>Quiz Buzzer System</h1>
        <p>
          Offline Local Wi-Fi Quiz Platform — Real-time Buzzers, Live TV Display &amp; Quiz Master Control
        </p>
      </div>

      <div className="home-grid">
        <Link to="/play" className="home-card">
          <div className="home-card-icon" style={{ background: "rgba(239, 68, 68, 0.2)", color: "#fca5a5" }}>
            <Smartphone size={26} />
          </div>
          <h2>Team Phone Buzzer</h2>
          <p style={{ color: "var(--text-muted)", fontSize: "0.92rem" }}>
            Select your team, enter PIN, and tap the buzzer button in real time.
          </p>
          <span className="badge badge-red" style={{ alignSelf: "flex-start", marginTop: "auto" }}>
            Open /play
          </span>
        </Link>

        <Link to="/display" className="home-card">
          <div className="home-card-icon" style={{ background: "rgba(16, 185, 129, 0.2)", color: "#6ee7b7" }}>
            <Monitor size={26} />
          </div>
          <h2>TV / Projector Display</h2>
          <p style={{ color: "var(--text-muted)", fontSize: "0.92rem" }}>
            Full-screen question, live countdown timer, first-buzz highlight &amp; scoreboard.
          </p>
          <span className="badge badge-green" style={{ alignSelf: "flex-start", marginTop: "auto" }}>
            Open /display
          </span>
        </Link>

        <Link to="/admin" className="home-card">
          <div className="home-card-icon" style={{ background: "rgba(59, 130, 246, 0.2)", color: "#93c5fd" }}>
            <ShieldCheck size={26} />
          </div>
          <h2>Quiz Master Admin</h2>
          <p style={{ color: "var(--text-muted)", fontSize: "0.92rem" }}>
            Control questions, open/lock buzzers, score teams, import Excel/CSV &amp; manage settings.
          </p>
          <span className="badge badge-blue" style={{ alignSelf: "flex-start", marginTop: "auto" }}>
            Open /admin
          </span>
        </Link>
      </div>

      <div className="card home-qr-box">
        <div style={{ flex: 1, minWidth: "240px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
            <Wifi size={18} color="#60a5fa" />
            <strong>Local Wi-Fi Quick Connect (For Team Phones)</strong>
          </div>
          <p style={{ color: "var(--text-muted)", fontSize: "0.9rem", marginBottom: "8px" }}>
            Connect phones to the same school Wi-Fi router and scan this QR code or open:
          </p>
          <code style={{ display: "inline-block", padding: "6px 10px", background: "#0b1222", borderRadius: "8px", color: "#93c5fd" }}>
            {playUrl}
          </code>
        </div>
        <img
          src={`/api/qr?url=${encodeURIComponent(playUrl)}`}
          alt="QR code for /play"
          style={{ width: 132, height: 132, borderRadius: 12, background: "#fff", padding: 6 }}
        />
      </div>
    </div>
  );
}
