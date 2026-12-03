import { useEffect, useState } from "react";
import { io } from "socket.io-client";

export function createQuizSocket() {
  return io(window.location.origin, {
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 500,
    reconnectionDelayMax: 2500,
  });
}

export async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(options.body && !(options.body instanceof FormData)
        ? { "Content-Type": "application/json" }
        : {}),
      ...(options.headers || {}),
    },
  });
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || data.message || `Request failed (${res.status})`);
    }
    return data;
  }
  if (!res.ok) {
    throw new Error(`Request failed (${res.status})`);
  }
  return res;
}

/**
 * Computes smooth remaining seconds aligned to server clock offset.
 */
export function useServerTimer(timer, serverTime) {
  const [remaining, setRemaining] = useState(timer?.remaining || 0);

  useEffect(() => {
    if (!timer?.end_epoch || !timer?.kind) {
      setRemaining(0);
      return;
    }

    const clockOffset = serverTime ? Date.now() / 1000 - serverTime : 0;

    const update = () => {
      const alignedNow = Date.now() / 1000 - clockOffset;
      const left = Math.max(0, timer.end_epoch - alignedNow);
      setRemaining(left);
    };

    update();
    const id = setInterval(update, 100);
    return () => clearInterval(id);
  }, [timer?.end_epoch, timer?.kind, serverTime]);

  return remaining;
}
