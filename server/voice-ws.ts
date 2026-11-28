import type http from "node:http";
import { performance } from "node:perf_hooks";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { answerVisitQuestion, applyVoiceUpdates } from "./gradium.ts";
import { trackEvent } from "./clickhouse.ts";
import { parseCookies, safeEqual } from "./security.ts";
import { analyzeTranscript } from "./transcript.ts";
import type { VisitManager } from "./visits.ts";

const DEFAULT_WS_BASE = "wss://api.gradium.ai/api";
const DEFAULT_VOICE_ID = "Bla6SbVMczYnOhfK";

function getGradiumWsBase(): string {
  const raw = process.env.GRADIUM_BASE_URL?.trim();
  if (!raw) return DEFAULT_WS_BASE;
  return raw.replace(/^http/i, "ws").replace(/\/+$/, "");
}

function getGradiumKey(): string {
  return process.env.GRADIUM_API_KEY?.trim() || "";
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function streamTtsToClient(
  clientWs: WebSocket,
  text: string,
  onDone: (cancelled: boolean) => void,
  signal: { cancelled: boolean }
): WebSocket | null {
  const apiKey = getGradiumKey();
  if (!apiKey || !text.trim()) {
    onDone(signal.cancelled);
    return null;
  }

  const ttsUrl = `${getGradiumWsBase()}/speech/tts`;
  const ttsWs = new WebSocket(ttsUrl, { headers: { "x-api-key": apiKey } });
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    try {
      if (ttsWs.readyState === WebSocket.OPEN) {
        ttsWs.close();
      } else if (ttsWs.readyState === WebSocket.CONNECTING) {
        ttsWs.terminate();
      }
    } catch { /* ignore */ }
    onDone(signal.cancelled);
  };

  ttsWs.on("open", () => {
    if (signal.cancelled) {
      finish();
      return;
    }
    ttsWs.send(
      JSON.stringify({
        type: "setup",
        model_name: "default",
        voice_id: process.env.GRADIUM_VOICE_ID?.trim() || DEFAULT_VOICE_ID,
        output_format: "pcm_24000",
      })
    );
  });

  ttsWs.on("message", (raw: RawData) => {
    if (signal.cancelled) {
      finish();
      return;
    }
    let msg: { type?: string; audio?: string; message?: string };
    try {
      msg = JSON.parse(raw.toString("utf8")) as { type?: string; audio?: string; message?: string };
    } catch {
      return;
    }

    if (msg.type === "ready") {
      ttsWs.send(JSON.stringify({ type: "text", text: text.trim() }));
      ttsWs.send(JSON.stringify({ type: "end_of_stream" }));
    } else if (msg.type === "audio" && typeof msg.audio === "string") {
      sendJson(clientWs, { type: "audio", audio: msg.audio, sampleRate: 24000 });
    } else if (msg.type === "end_of_stream" || msg.type === "error") {
      finish();
    }
  });

  ttsWs.on("error", () => finish());
  ttsWs.on("close", () => finish());
  return ttsWs;
}

export function attachVoiceWebSocket(
  server: http.Server,
  manager: VisitManager,
  adminToken?: string
): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    const host = req.headers.host ?? "localhost";
    let url: URL;
    try {
      url = new URL(req.url ?? "/", `http://${host}`);
    } catch {
      socket.destroy();
      return;
    }

    if (url.pathname !== "/ws/voice") {
      return;
    }

    if (adminToken) {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies["visitproof_admin"];
      if (!token || !safeEqual(token, adminToken)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
    }

    wss.handleUpgrade(req, socket, head, (clientWs) => {
      wss.emit("connection", clientWs, req, url);
    });
  });

  wss.on("connection", (clientWs: WebSocket, _req: http.IncomingMessage, url: URL) => {
    const mode = url.searchParams.get("mode") === "call" ? "call" : "note";
    const apiKey = getGradiumKey();
    if (!apiKey) {
      sendJson(clientWs, {
        type: "error",
        message: "Gradium voice is not configured yet (GRADIUM_API_KEY missing)",
      });
      clientWs.close();
      return;
    }

    let sttWs: WebSocket | null = null;
    let sttReady = false;
    let pendingAudio: string[] = [];
    let transcriptParts: string[] = [];
    let silenceTimer: NodeJS.Timeout | null = null;
    let answering = false;
    let activeTts: WebSocket | null = null;
    let ttsCancel = { cancelled: false };
    let closed = false;

    const currentText = () => transcriptParts.join(" ").replace(/\s+/g, " ").trim();

    const clearSilenceTimer = () => {
      if (silenceTimer) {
        clearTimeout(silenceTimer);
        silenceTimer = null;
      }
    };

    const stopActiveTts = () => {
      ttsCancel.cancelled = true;
      const oldTts = activeTts;
      activeTts = null;
      if (oldTts) {
        try {
          if (oldTts.readyState === WebSocket.OPEN) oldTts.close();
          else if (oldTts.readyState === WebSocket.CONNECTING) oldTts.terminate();
        } catch { /* ignore */ }
      }
    };

    const closeStt = () => {
      const old = sttWs;
      sttWs = null;
      sttReady = false;
      pendingAudio = [];
      if (old) {
        try {
          if (old.readyState === WebSocket.OPEN) {
            old.send(JSON.stringify({ type: "end_of_stream" }));
            old.close();
          } else if (old.readyState === WebSocket.CONNECTING) {
            old.terminate();
          }
        } catch { /* ignore */ }
      }
    };

    const openStt = () => {
      closeStt();
      if (closed) return;
      const asrUrl = `${getGradiumWsBase()}/speech/asr`;
      const ws = new WebSocket(asrUrl, { headers: { "x-api-key": apiKey } });
      sttWs = ws;

      ws.on("open", () => {
        if (sttWs !== ws || closed) return;
        ws.send(
          JSON.stringify({
            type: "setup",
            model_name: "default",
            input_format: "pcm",
            json_config: { language: "en", delay_in_frames: 10 },
          })
        );
      });

      ws.on("message", (raw: RawData) => {
        if (sttWs !== ws || closed) return;
        let msg: { type?: string; text?: string; message?: string };
        try {
          msg = JSON.parse(raw.toString("utf8")) as { type?: string; text?: string; message?: string };
        } catch {
          return;
        }

        if (msg.type === "ready") {
          sttReady = true;
          sendJson(clientWs, { type: "ready", mode });
          for (const b64 of pendingAudio) {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "audio", audio: b64 }));
            }
          }
          pendingAudio = [];
        } else if (msg.type === "text" && typeof msg.text === "string" && msg.text.trim()) {
          if (answering) return;
          transcriptParts.push(msg.text.trim());
          const full = currentText();
          sendJson(clientWs, { type: "transcript", delta: msg.text.trim(), text: full });

          if (mode === "call") {
            clearSilenceTimer();
            silenceTimer = setTimeout(() => {
              void triggerCallTurn();
            }, 1250);
          }
        } else if (msg.type === "error") {
          sendJson(clientWs, { type: "error", message: msg.message || "Gradium STT stream error" });
        }
      });

      ws.on("error", () => {
        if (sttWs !== ws || closed) return;
        sendJson(clientWs, { type: "error", message: "Gradium STT connection error" });
      });

      ws.on("close", () => {
        if (sttWs === ws) {
          sttWs = null;
          sttReady = false;
        }
      });
    };

    const triggerCallTurn = async () => {
      if (closed || answering) return;
      clearSilenceTimer();
      const question = currentText();
      if (!question) return;

      answering = true;
      transcriptParts = [];
      closeStt();
      sendJson(clientWs, { type: "thinking", question });

      try {
        const turnStart = performance.now();
        const state = manager.getActiveState();
        const { answer, updates } = await answerVisitQuestion(question, {
          clientName: manager.getActiveMeta().clientName,
          blockers: state.blockers,
          flags: state.flags,
          items: state.items,
          results: state.results,
        });

        let updatedCount = 0;
        if (updates.length > 0) {
          updatedCount = await applyVoiceUpdates(state, updates);
          if (updatedCount > 0) {
            await state.appendVoiceTurns([{ speaker: "Consultant", text: question }]);
          }
        }

        trackEvent({
          visitId: manager.activeId,
          clientName: manager.getActiveMeta().clientName,
          eventType: "voice_call",
          status: "ok",
          latencyMs: Math.round(performance.now() - turnStart),
          itemsFilled: updatedCount,
          blockersCount: state.blockers.length,
          detail: updatedCount > 0 ? `Updated ${updatedCount} item(s) via Call Mode` : "Answered visit question via Call Mode",
        });

        if (closed) return;
        sendJson(clientWs, {
          type: "answer",
          question,
          answer,
          updatedCount,
          ...(updatedCount > 0
            ? { state: { ...state.toPublicState(), activeVisit: manager.getActiveMeta() } }
            : {}),
        });
        ttsCancel = { cancelled: false };
        activeTts = streamTtsToClient(
          clientWs,
          answer,
          (wasCancelled) => {
            activeTts = null;
            if (wasCancelled || closed) return;
            answering = false;
            sendJson(clientWs, { type: "audio_end" });
            openStt();
          },
          ttsCancel
        );
      } catch {
        answering = false;
        if (!closed) {
          sendJson(clientWs, { type: "error", message: "Could not answer right now. Try again." });
          openStt();
        }
      }
    };

    openStt();

    clientWs.on("message", async (data: RawData, isBinary: boolean) => {
      if (closed) return;

      if (isBinary) {
        if (answering) return;
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        if (buf.length < 2) return;
        const evenBuf = buf.length % 2 === 0 ? buf : buf.subarray(0, buf.length - 1);
        const b64 = evenBuf.toString("base64");
        if (sttReady && sttWs && sttWs.readyState === WebSocket.OPEN) {
          sttWs.send(JSON.stringify({ type: "audio", audio: b64 }));
        } else if (pendingAudio.length < 40) {
          pendingAudio.push(b64);
        }
        return;
      }

      let cmd: { type?: string };
      try {
        cmd = JSON.parse(data.toString("utf8")) as { type?: string };
      } catch {
        return;
      }

      if (cmd.type === "interrupt" && mode === "call") {
        stopActiveTts();
        answering = false;
        transcriptParts = [];
        sendJson(clientWs, { type: "interrupted" });
        openStt();
      } else if (cmd.type === "commit" && mode === "call") {
        void triggerCallTurn();
      } else if (cmd.type === "stop" && mode === "note") {
        clearSilenceTimer();
        // Give Gradium a brief moment to flush final trailing words after end_of_stream.
        if (sttWs && sttWs.readyState === WebSocket.OPEN) {
          try {
            sttWs.send(JSON.stringify({ type: "end_of_stream" }));
          } catch { /* ignore */ }
          await new Promise((r) => setTimeout(r, 450));
        }
        closeStt();
        const finalText = currentText();
        if (!finalText) {
          sendJson(clientWs, { type: "error", message: "No speech detected in voice note" });
          clientWs.close();
          return;
        }
        try {
          const state = manager.getActiveState();
          const updatedTranscript = await state.appendVoiceNote(finalText);
          const tStart = performance.now();
          const tOut = await analyzeTranscript(state.items, updatedTranscript);
          await state.setAnalysisResults({
            transcriptCandidates: tOut.candidates,
            transcriptFlags: tOut.flags,
            photoAnalyses: state.photoAnalyses,
            timings: { ...state.timings, voiceNote: Number(((performance.now() - tStart) / 1000).toFixed(2)) },
          });
          sendJson(clientWs, {
            type: "saved",
            text: finalText,
            state: { ...state.toPublicState(), activeVisit: manager.getActiveMeta() },
          });
        } catch {
          sendJson(clientWs, { type: "error", message: "Could not save voice note" });
        } finally {
          clientWs.close();
        }
      }
    });

    clientWs.on("close", () => {
      closed = true;
      clearSilenceTimer();
      stopActiveTts();
      closeStt();
    });
  });
}
