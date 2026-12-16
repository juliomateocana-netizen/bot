const crypto = require("crypto");
const {
  isAiAvailable,
  clearConversationHistory,
  askBotSupportAI,
  askBotSupportAudioAI
} = require("./ai_support");
const { escapeHtmlSafe } = require("./security");

const HELP_TICKET_TIMEOUT_MS = Number(process.env.HELP_TICKET_TIMEOUT_MINUTES || 30) * 60 * 1000;
const MAX_JSON_BODY_BYTES = 5 * 1024 * 1024; // 5 MB max for audio fallback payloads

const TICKET_MODE = {
  CHOOSE_MODE: "CHOOSE_MODE",
  CHAT: "CHAT",
  CALL: "CALL"
};

function normalizeDigits(val) {
  return String(val || "").replace(/\D/g, "");
}

function readJsonBody(req, maxBytes = MAX_JSON_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Payload demasiado grande"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error("JSON inválido"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function renderCallClosedHtml(botName, message) {
  const safeBot = escapeHtmlSafe(botName || "Masa Universitaria Bot");
  const safeMsg = escapeHtmlSafe(message || "Esta llamada ya ha finalizado y tu ticket de ayuda está cerrado.");
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
  <title>Llamada finalizada — ${safeBot}</title>
  <style>
    body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:#0b1120; color:#f8fafc; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px; text-align:center; }
    .card { background:#111827; border:1px solid #1f2937; border-radius:24px; padding:32px 24px; max-width:380px; width:100%; box-shadow:0 20px 50px rgba(0,0,0,0.45); }
    .icon { font-size:48px; margin-bottom:12px; }
    h1 { font-size:1.3rem; margin:0 0 10px; }
    p { color:#94a3b8; font-size:0.95rem; line-height:1.5; margin:0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">📞</div>
    <h1>Llamada finalizada</h1>
    <p>${safeMsg}</p>
  </div>
</body>
</html>`;
}

function renderVoiceCallHtml({ token, ticketId, botName }) {
  const safeBot = escapeHtmlSafe(botName || "Masa Universitaria Bot");
  const safeTicket = escapeHtmlSafe(ticketId);
  const safeToken = escapeHtmlSafe(token);

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
  <title>Llamada de Soporte — ${safeBot}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at top, #172554 0%, #0b1120 65%);
      color: #f8fafc;
      min-height: 100dvh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-between;
      padding: 20px 16px 28px;
    }
    .header { text-align: center; width: 100%; max-width: 440px; }
    .badge {
      display: inline-block;
      background: rgba(56, 189, 248, 0.16);
      color: #7dd3fc;
      border: 1px solid rgba(56, 189, 248, 0.35);
      border-radius: 999px;
      padding: 4px 12px;
      font-size: 0.78rem;
      font-weight: 600;
      margin-bottom: 10px;
    }
    h1 { font-size: 1.35rem; margin: 0; font-weight: 700; }
    .timer { color: #94a3b8; font-size: 0.95rem; margin-top: 6px; font-variant-numeric: tabular-nums; }

    .orb-wrap {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      margin: 14px 0;
    }
    .orb {
      width: 128px;
      height: 128px;
      border-radius: 50%;
      background: linear-gradient(135deg, #2563eb, #06b6d4);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 46px;
      box-shadow: 0 0 0 0 rgba(37, 99, 235, 0.55);
      transition: transform 0.25s ease, background 0.3s ease;
    }
    .orb.listening {
      background: linear-gradient(135deg, #16a34a, #22c55e);
      animation: pulse 1.5s infinite;
    }
    .orb.thinking {
      background: linear-gradient(135deg, #d97706, #f59e0b);
      animation: pulse 1s infinite;
    }
    .orb.speaking {
      background: linear-gradient(135deg, #2563eb, #38bdf8);
      animation: pulse 1.1s infinite;
    }
    @keyframes pulse {
      0% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0.55); transform: scale(1); }
      70% { box-shadow: 0 0 0 26px rgba(56, 189, 248, 0); transform: scale(1.04); }
      100% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0); transform: scale(1); }
    }
    .status {
      margin-top: 14px;
      font-size: 0.95rem;
      color: #cbd5e1;
      min-height: 22px;
      text-align: center;
    }

    .transcript {
      width: 100%;
      max-width: 440px;
      flex: 1;
      max-height: 30dvh;
      overflow-y: auto;
      background: rgba(15, 23, 42, 0.65);
      border: 1px solid rgba(148, 163, 184, 0.16);
      border-radius: 18px;
      padding: 12px;
      margin: 10px 0 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .msg {
      padding: 8px 12px;
      border-radius: 14px;
      font-size: 0.88rem;
      line-height: 1.4;
      max-width: 88%;
      word-wrap: break-word;
    }
    .msg.bot { background: #1e293b; color: #e2e8f0; align-self: flex-start; border-bottom-left-radius: 4px; }
    .msg.user { background: #1d4ed8; color: #fff; align-self: flex-end; border-bottom-right-radius: 4px; }

    .controls {
      width: 100%;
      max-width: 440px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      align-items: center;
    }
    .start-btn {
      width: 100%;
      padding: 16px;
      border: none;
      border-radius: 16px;
      background: linear-gradient(135deg, #16a34a, #22c55e);
      color: #fff;
      font-size: 1.05rem;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 10px 25px rgba(22, 163, 74, 0.35);
    }
    .call-actions {
      display: none;
      width: 100%;
      align-items: center;
      justify-content: center;
      gap: 18px;
    }
    .round-btn {
      width: 60px;
      height: 60px;
      border-radius: 50%;
      border: 1px solid rgba(148, 163, 184, 0.25);
      background: #1e293b;
      color: #f8fafc;
      font-size: 24px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .round-btn.active { background: #2563eb; border-color: #60a5fa; }
    .round-btn.hangup {
      width: 68px;
      height: 68px;
      background: #dc2626;
      border-color: #ef4444;
      font-size: 26px;
      box-shadow: 0 10px 25px rgba(220, 38, 38, 0.45);
    }
    .ptt-btn {
      display: none;
      width: 100%;
      padding: 13px;
      border-radius: 14px;
      border: 1px solid rgba(56, 189, 248, 0.4);
      background: #1e293b;
      color: #f8fafc;
      font-size: 0.95rem;
      font-weight: 600;
      cursor: pointer;
    }
    .ptt-btn.recording { background: #16a34a; border-color: #4ade80; }
    .text-fallback {
      display: none;
      width: 100%;
      gap: 8px;
    }
    .text-fallback input {
      flex: 1;
      padding: 10px 12px;
      border-radius: 12px;
      border: 1px solid #334155;
      background: #0f172a;
      color: #f8fafc;
      font-size: 0.9rem;
    }
    .text-fallback button {
      padding: 10px 14px;
      border-radius: 12px;
      border: none;
      background: #2563eb;
      color: #fff;
      font-weight: 600;
      cursor: pointer;
    }
    .ended-box {
      display: none;
      text-align: center;
      background: rgba(15, 23, 42, 0.9);
      border: 1px solid #334155;
      border-radius: 16px;
      padding: 18px;
      width: 100%;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="badge">🎫 Ticket ${safeTicket}</div>
    <h1>${safeBot}</h1>
    <div class="timer" id="timer">Listo para conectar</div>
  </div>

  <div class="orb-wrap">
    <div class="orb" id="orb">🤖</div>
    <div class="status" id="status">Pulsa "Iniciar llamada" para hablar con el asistente IA</div>
  </div>

  <div class="transcript" id="transcript"></div>

  <div class="controls">
    <button class="start-btn" id="startBtn">📞 Iniciar llamada</button>

    <button class="ptt-btn" id="pttBtn">🎙️ Pulsar para hablar / detener</button>

    <div class="call-actions" id="callActions">
      <button class="round-btn active" id="micBtn" title="Micrófono">🎙️</button>
      <button class="round-btn hangup" id="hangupBtn" title="Colgar llamada">📵</button>
      <button class="round-btn active" id="speakerBtn" title="Voz del asistente">🔊</button>
    </div>

    <form class="text-fallback" id="textForm">
      <input id="textInput" type="text" placeholder="O escribe tu duda aquí..." autocomplete="off" />
      <button type="submit">Enviar</button>
    </form>

    <div class="ended-box" id="endedBox">
      <strong>📞 Llamada finalizada</strong>
      <p style="color:#94a3b8;margin:8px 0 0;font-size:0.9rem;">Tu ticket de ayuda (${safeTicket}) se ha cerrado automáticamente en WhatsApp.</p>
    </div>
  </div>

  <script>
    (function () {
      const TOKEN = ${JSON.stringify(safeToken)};
      const BOT_NAME = ${JSON.stringify(safeBot)};

      const orbEl = document.getElementById("orb");
      const statusEl = document.getElementById("status");
      const timerEl = document.getElementById("timer");
      const transcriptEl = document.getElementById("transcript");
      const startBtn = document.getElementById("startBtn");
      const callActions = document.getElementById("callActions");
      const micBtn = document.getElementById("micBtn");
      const speakerBtn = document.getElementById("speakerBtn");
      const hangupBtn = document.getElementById("hangupBtn");
      const pttBtn = document.getElementById("pttBtn");
      const textForm = document.getElementById("textForm");
      const textInput = document.getElementById("textInput");
      const endedBox = document.getElementById("endedBox");

      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;
      let recognition = null;
      let mediaRecorder = null;
      let audioChunks = [];
      let isRecordingAudio = false;

      let callActive = false;
      let callEnded = false;
      let micEnabled = true;
      let speakerEnabled = true;
      let isBusy = false;
      let startedAt = 0;
      let timerInterval = null;

      function setOrbState(state, text) {
        orbEl.className = "orb" + (state ? " " + state : "");
        statusEl.textContent = text || "";
      }

      function addBubble(who, text) {
        const div = document.createElement("div");
        div.className = "msg " + who;
        div.textContent = text;
        transcriptEl.appendChild(div);
        transcriptEl.scrollTop = transcriptEl.scrollHeight;
      }

      function updateTimer() {
        const secs = Math.floor((Date.now() - startedAt) / 1000);
        const mm = String(Math.floor(secs / 60)).padStart(2, "0");
        const ss = String(secs % 60).padStart(2, "0");
        timerEl.textContent = "En llamada · " + mm + ":" + ss;
      }

      function pickSpanishVoice() {
        if (!("speechSynthesis" in window)) return null;
        const voices = window.speechSynthesis.getVoices() || [];
        return (
          voices.find((v) => /^es-ES/i.test(v.lang)) ||
          voices.find((v) => /^es/i.test(v.lang)) ||
          null
        );
      }

      function speakText(text, onDone) {
        if (!speakerEnabled || !("speechSynthesis" in window) || !text) {
          if (onDone) onDone();
          return;
        }
        try {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(text);
          utter.lang = "es-ES";
          utter.rate = 1.03;
          const voice = pickSpanishVoice();
          if (voice) utter.voice = voice;
          setOrbState("speaking", "Hablando...");
          utter.onend = () => { if (onDone) onDone(); };
          utter.onerror = () => { if (onDone) onDone(); };
          window.speechSynthesis.speak(utter);
        } catch (_) {
          if (onDone) onDone();
        }
      }

      function startListening() {
        if (!callActive || callEnded || !micEnabled || isBusy) return;
        if (!SpeechRecognition) {
          setOrbState("", "Pulsa el botón de micrófono para hablar");
          return;
        }
        try {
          if (!recognition) {
            recognition = new SpeechRecognition();
            recognition.lang = "es-ES";
            recognition.interimResults = false;
            recognition.continuous = false;
            recognition.maxAlternatives = 1;

            recognition.onstart = () => {
              if (callActive && !isBusy) setOrbState("listening", "Escuchando... habla ahora");
            };
            recognition.onresult = (event) => {
              const transcript =
                event.results && event.results[0] && event.results[0][0]
                  ? event.results[0][0].transcript.trim()
                  : "";
              if (transcript) {
                sendUserText(transcript);
              }
            };
            recognition.onerror = (e) => {
              if (e && (e.error === "not-allowed" || e.error === "service-not-allowed")) {
                setOrbState("", "Permiso de micrófono denegado. Puedes escribir abajo.");
                micEnabled = false;
                micBtn.classList.remove("active");
                return;
              }
              if (callActive && !isBusy && micEnabled) {
                setTimeout(startListening, 700);
              }
            };
            recognition.onend = () => {
              if (callActive && !isBusy && micEnabled) {
                setTimeout(startListening, 350);
              }
            };
          }
          recognition.start();
        } catch (_) {}
      }

      function stopListening() {
        if (recognition) {
          try { recognition.abort(); } catch (_) {}
        }
      }

      async function sendUserText(text) {
        if (!callActive || callEnded || isBusy) return;
        const clean = String(text || "").trim();
        if (!clean) return;
        isBusy = true;
        stopListening();
        addBubble("user", clean);
        setOrbState("thinking", "Pensando...");

        try {
          const resp = await fetch("/api/call/" + encodeURIComponent(TOKEN) + "/message", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: clean })
          });
          const data = await resp.json().catch(() => null);
          if (resp.status === 410 || (data && data.closed)) {
            finishCallUi("El ticket de ayuda ya está cerrado.");
            return;
          }
          const reply = (data && (data.spokenText || data.reply)) || "Lo siento, no pude responder en este momento. Intenta preguntarme de nuevo.";
          addBubble("bot", reply);
          speakText(reply, () => {
            isBusy = false;
            if (callActive && !callEnded) {
              if (micEnabled) startListening();
              else setOrbState("", "Micrófono silenciado");
            }
          });
        } catch (_) {
          isBusy = false;
          setOrbState("", "Error de conexión. Intenta de nuevo.");
          if (micEnabled) setTimeout(startListening, 1000);
        }
      }

      async function togglePttRecording() {
        if (!callActive || callEnded || isBusy) return;
        if (!isRecordingAudio) {
          try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            audioChunks = [];
            mediaRecorder = new MediaRecorder(stream);
            mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) audioChunks.push(e.data); };
            mediaRecorder.onstop = async () => {
              stream.getTracks().forEach((t) => t.stop());
              const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || "audio/webm" });
              await sendAudioBlob(blob);
            };
            mediaRecorder.start();
            isRecordingAudio = true;
            pttBtn.classList.add("recording");
            pttBtn.textContent = "⏹️ Detener y enviar";
            setOrbState("listening", "Grabando tu pregunta...");
          } catch (_) {
            setOrbState("", "No se pudo acceder al micrófono. Usa el cuadro de texto.");
          }
        } else {
          isRecordingAudio = false;
          pttBtn.classList.remove("recording");
          pttBtn.textContent = "🎙️ Pulsar para hablar";
          if (mediaRecorder && mediaRecorder.state !== "inactive") {
            mediaRecorder.stop();
          }
        }
      }

      async function sendAudioBlob(blob) {
        isBusy = true;
        setOrbState("thinking", "Escuchando y pensando...");
        addBubble("user", "🎙️ [Audio enviado]");
        try {
          const reader = new FileReader();
          const b64 = await new Promise((resolve, reject) => {
            reader.onloadend = () => {
              const res = String(reader.result || "");
              resolve(res.includes(",") ? res.split(",")[1] : res);
            };
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          const resp = await fetch("/api/call/" + encodeURIComponent(TOKEN) + "/audio", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ audioBase64: b64, mimeType: blob.type || "audio/webm" })
          });
          const data = await resp.json().catch(() => null);
          if (resp.status === 410 || (data && data.closed)) {
            finishCallUi("El ticket de ayuda ya está cerrado.");
            return;
          }
          const reply = (data && (data.spokenText || data.reply)) || "No pude entender el audio. Intenta hablar de nuevo.";
          addBubble("bot", reply);
          speakText(reply, () => {
            isBusy = false;
            setOrbState("", "Pulsa el botón para hacer otra pregunta");
          });
        } catch (_) {
          isBusy = false;
          setOrbState("", "Error enviando audio. Intenta de nuevo.");
        }
      }

      function notifyHangup(useBeacon) {
        if (callEnded) return;
        callEnded = true;
        callActive = false;
        const url = "/api/call/" + encodeURIComponent(TOKEN) + "/end";
        if (useBeacon && navigator.sendBeacon) {
          navigator.sendBeacon(url, new Blob([JSON.stringify({ reason: "hangup" })], { type: "application/json" }));
        } else {
          fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reason: "hangup" }),
            keepalive: true
          }).catch(() => {});
        }
      }

      function finishCallUi(msg) {
        stopListening();
        if ("speechSynthesis" in window) {
          try { window.speechSynthesis.cancel(); } catch (_) {}
        }
        if (timerInterval) clearInterval(timerInterval);
        startBtn.style.display = "none";
        callActions.style.display = "none";
        pttBtn.style.display = "none";
        textForm.style.display = "none";
        endedBox.style.display = "block";
        timerEl.textContent = "Llamada finalizada";
        setOrbState("", msg || "Ticket cerrado automáticamente");
      }

      startBtn.addEventListener("click", () => {
        callActive = true;
        startedAt = Date.now();
        startBtn.style.display = "none";
        callActions.style.display = "flex";
        textForm.style.display = "flex";
        if (!SpeechRecognition) {
          pttBtn.style.display = "block";
          pttBtn.textContent = "🎙️ Pulsar para hablar";
        }
        updateTimer();
        timerInterval = setInterval(updateTimer, 1000);

        const greeting = "Hola, soy el asistente de " + BOT_NAME + ". ¿Qué duda tienes sobre el bot?";
        addBubble("bot", greeting);
        speakText(greeting, () => {
          if (callActive && !callEnded && micEnabled) startListening();
        });
      });

      micBtn.addEventListener("click", () => {
        micEnabled = !micEnabled;
        micBtn.classList.toggle("active", micEnabled);
        micBtn.textContent = micEnabled ? "🎙️" : "🔇";
        if (micEnabled) {
          startListening();
        } else {
          stopListening();
          setOrbState("", "Micrófono silenciado");
        }
      });

      speakerBtn.addEventListener("click", () => {
        speakerEnabled = !speakerEnabled;
        speakerBtn.classList.toggle("active", speakerEnabled);
        speakerBtn.textContent = speakerEnabled ? "🔊" : "🔈";
        if (!speakerEnabled && "speechSynthesis" in window) {
          try { window.speechSynthesis.cancel(); } catch (_) {}
        }
      });

      pttBtn.addEventListener("click", togglePttRecording);

      hangupBtn.addEventListener("click", () => {
        notifyHangup(false);
        finishCallUi("Has colgado la llamada. Ticket cerrado.");
      });

      textForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const val = textInput.value.trim();
        if (!val) return;
        textInput.value = "";
        sendUserText(val);
      });

      window.addEventListener("pagehide", () => {
        if (callActive && !callEnded) notifyHangup(true);
      });

      if ("speechSynthesis" in window) {
        window.speechSynthesis.onvoiceschanged = () => {};
      }
    })();
  </script>
</body>
</html>`;
}

function createHelpTicketManager({ sendPrivateMessage, getBotName, getPublicBaseUrl }) {
  const activeTickets = new Map(); // ticketKey -> ticket
  const callTokens = new Map(); // token -> ticketKey
  let ticketCounter = 0;

  function buildUserKeys(sender, senderJid) {
    const keys = [];
    if (sender && sender.key) keys.push(`k:${sender.key}`);
    const phone = normalizeDigits((sender && sender.phone) || "");
    if (phone) keys.push(`p:${phone}`);
    if (sender && sender.lid) keys.push(`l:${sender.lid}`);
    if (senderJid) keys.push(`j:${senderJid}`);
    return keys;
  }

  function findHelpTicketForUser(sender, senderJid) {
    const candidateKeys = buildUserKeys(sender, senderJid);
    for (const ticket of activeTickets.values()) {
      for (const ck of candidateKeys) {
        if (ticket.matchKeys.includes(ck)) return ticket;
      }
      const p1 = normalizeDigits(ticket.phone);
      const p2 = normalizeDigits(sender && sender.phone);
      if (p1 && p2 && p1.length >= 9 && (p1.endsWith(p2) || p2.endsWith(p1))) {
        return ticket;
      }
    }
    return null;
  }

  function scheduleTimeout(ticket) {
    if (ticket.timeoutHandle) {
      clearTimeout(ticket.timeoutHandle);
      ticket.timeoutHandle = null;
    }
    ticket.lastActivityAt = Date.now();
    ticket.timeoutHandle = setTimeout(() => {
      closeHelpTicket(ticket, "timeout").catch((err) => {
        console.error("[HELP TICKET] Error cerrando por inactividad:", err.message || err);
      });
    }, HELP_TICKET_TIMEOUT_MS);
    if (typeof ticket.timeoutHandle.unref === "function") {
      ticket.timeoutHandle.unref();
    }
  }

  async function closeHelpTicket(ticket, reason = "manual") {
    if (!ticket || ticket.closed) return false;
    ticket.closed = true;

    if (ticket.timeoutHandle) {
      clearTimeout(ticket.timeoutHandle);
      ticket.timeoutHandle = null;
    }
    if (ticket.callToken) {
      callTokens.delete(ticket.callToken);
    }
    activeTickets.delete(ticket.id);
    clearConversationHistory(ticket.aiUserKey);

    let msg = "";
    if (reason === "timeout") {
      msg = [
        `⏰ *Ticket de ayuda cerrado (${ticket.id})*`,
        `Como no hemos recibido respuesta tuya durante 30 minutos, he cerrado tu ticket de ayuda automáticamente.`,
        `Si vuelves a necesitar ayuda sobre el bot, escribe \`!help\`.`
      ].join("\n");
    } else if (reason === "hangup") {
      msg = [
        `📞 *Llamada finalizada — Ticket cerrado (${ticket.id})*`,
        `Gracias por usar el asistente. Como has colgado la llamada, he cerrado tu ticket de ayuda automáticamente.`,
        `Si tienes otra duda sobre el bot, escribe \`!help\`.`
      ].join("\n");
    } else if (reason === "manual") {
      msg = `✅ *Ticket de ayuda cerrado (${ticket.id}).* Si necesitas ayuda de nuevo, escribe \`!help\`.`;
    }

    if (msg && typeof sendPrivateMessage === "function") {
      try {
        await sendPrivateMessage(ticket.privateJid, msg);
      } catch (err) {
        console.error("[HELP TICKET] Error enviando aviso de cierre:", err.message || err);
      }
    }
    return true;
  }

  async function openHelpTicket({ sender, privateJid }) {
    if (!privateJid || !isAiAvailable()) return null;

    // Close any previous open ticket for this user silently before opening a new one
    const existing = findHelpTicketForUser(sender, privateJid);
    if (existing) {
      await closeHelpTicket(existing, "replaced");
    }

    ticketCounter += 1;
    const ticketId = `AYUDA-${ticketCounter}`;
    const ticket = {
      id: ticketId,
      privateJid,
      phone: normalizeDigits(sender && sender.phone),
      aiUserKey: (sender && sender.key) || privateJid,
      matchKeys: buildUserKeys(sender, privateJid),
      mode: TICKET_MODE.CHOOSE_MODE,
      callToken: null,
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      timeoutHandle: null,
      closed: false
    };

    activeTickets.set(ticket.id, ticket);
    scheduleTimeout(ticket);

    const promptMsg = [
      `🎫 *Ticket de ayuda abierto (${ticket.id})*`,
      ``,
      `¿Cómo prefieres recibir asistencia sobre el bot?`,
      `1️⃣ *Chat* — Responde \`1\` o \`chat\` para escribirme tus dudas por aquí.`,
      `2️⃣ *Llamada* — Responde \`2\` o \`llamada\` para hablar por voz en tiempo real con la IA.`,
      ``,
      `_(Si no respondes en 30 minutos o escribes \`!cerrar\`, cerraré tu ticket automáticamente.)_`
    ].join("\n");

    await sendPrivateMessage(privateJid, promptMsg);
    return ticket;
  }

  async function handlePrivateTicketMessage({ sender, senderJid, body }) {
    const ticket = findHelpTicketForUser(sender, senderJid);
    if (!ticket || ticket.closed) {
      return { handled: false };
    }

    // Update privateJid if needed and reset 30-min inactivity timer
    ticket.privateJid = senderJid || ticket.privateJid;
    scheduleTimeout(ticket);

    const trimmed = String(body || "").trim();
    if (!trimmed) return { handled: true };

    const lower = trimmed.toLowerCase();

    // Manual close command
    if (["!cerrar", "cerrar", "cerrar ticket", "salir", "!salir", "fin"].includes(lower)) {
      await closeHelpTicket(ticket, "manual");
      return { handled: true };
    }

    // Step 1: User must choose between Chat (1) or Call (2)
    if (ticket.mode === TICKET_MODE.CHOOSE_MODE) {
      const wantsChat = /^(1|chat|por chat|texto|escribir|mensaje|mensajes)\b/i.test(lower);
      const wantsCall = /^(2|llamada|por llamada|llamar|voz|hablar|telefono|teléfono|call)\b/i.test(lower);

      if (wantsChat) {
        ticket.mode = TICKET_MODE.CHAT;
        await sendPrivateMessage(
          ticket.privateJid,
          [
            `💬 *Asistencia por chat activada (${ticket.id})*`,
            `¿Qué necesitas? Pregúntame cualquier duda sobre el funcionamiento del bot y te ayudaré al momento.`,
            `_(Cuando termines, escribe \`!cerrar\`.)_`
          ].join("\n")
        );
        return { handled: true };
      }

      if (wantsCall) {
        ticket.mode = TICKET_MODE.CALL;
        const token = crypto.randomBytes(16).toString("hex");
        ticket.callToken = token;
        callTokens.set(token, ticket.id);

        const baseUrl = String(getPublicBaseUrl() || "").replace(/\/+$/, "");
        const callUrl = `${baseUrl}/call/${token}`;

        await sendPrivateMessage(
          ticket.privateJid,
          [
            `📞 *Llamada de asistencia IA lista (${ticket.id})*`,
            ``,
            `Pulsa este enlace para entrar en la llamada de voz en tiempo real con el asistente:`,
            `👉 ${callUrl}`,
            ``,
            `🎙️ Permite el micrófono al abrirla y habla con naturalidad para resolver tus dudas sobre el bot.`,
            `🔴 Cuando cuelgues la llamada, tu ticket se cerrará automáticamente.`
          ].join("\n")
        );
        return { handled: true };
      }

      await sendPrivateMessage(
        ticket.privateJid,
        [
          `❗ Antes de empezar, elige cómo prefieres la asistencia (${ticket.id}):`,
          `• Responde *1* o *chat* para escribir por aquí.`,
          `• Responde *2* o *llamada* para hablar por voz.`,
          `_(O escribe \`!cerrar\` para cerrar el ticket.)_`
        ].join("\n")
      );
      return { handled: true };
    }

    // Step 2a: User is in CALL mode and wrote in WhatsApp
    if (ticket.mode === TICKET_MODE.CALL) {
      if (/\b(chat|texto|escribir)\b/i.test(lower)) {
        if (ticket.callToken) {
          callTokens.delete(ticket.callToken);
          ticket.callToken = null;
        }
        ticket.mode = TICKET_MODE.CHAT;
        await sendPrivateMessage(
          ticket.privateJid,
          `💬 Cambiado a *asistencia por chat (${ticket.id})*. ¿Qué duda tienes sobre el bot?`
        );
        return { handled: true };
      }
      const baseUrl = String(getPublicBaseUrl() || "").replace(/\/+$/, "");
      const callUrl = ticket.callToken ? `${baseUrl}/call/${ticket.callToken}` : "";
      await sendPrivateMessage(
        ticket.privateJid,
        [
          `📞 Tu ticket *${ticket.id}* está en modo llamada.`,
          callUrl ? `👉 Entra aquí: ${callUrl}` : "",
          `_(Si prefieres cambiar a chat escribe \`chat\`, o \`!cerrar\` para cerrar el ticket.)_`
        ].filter(Boolean).join("\n")
      );
      return { handled: true };
    }

    // Step 2b: User is in CHAT mode -> answer bot-support question via Gemini
    if (ticket.mode === TICKET_MODE.CHAT) {
      if (trimmed.startsWith("!")) {
        return { handled: false };
      }
      const aiRes = await askBotSupportAI({
        userKey: ticket.aiUserKey,
        userText: trimmed,
        botName: getBotName(),
        voiceMode: false
      });
      if (aiRes.ok && aiRes.reply) {
        await sendPrivateMessage(ticket.privateJid, aiRes.reply);
      } else if (aiRes.quotaExhausted) {
        await closeHelpTicket(ticket, "replaced");
        await sendPrivateMessage(
          ticket.privateJid,
          "ℹ️ El asistente IA no está disponible temporalmente. Usa `!help` para ver la lista de comandos disponibles o contacta con un administrador."
        );
      } else if (aiRes.skipped === "api_error") {
        await sendPrivateMessage(
          ticket.privateJid,
          "⚠️ Ahora mismo no pude conectar con el asistente IA. Intenta de nuevo en unos segundos o contacta con un administrador."
        );
      }
      return { handled: true };
    }

    return { handled: false };
  }

  async function handleCallHttpRequest(req, res, parsedUrl) {
    const urlPath = parsedUrl.pathname;
    const botName = getBotName();

    // GET /call/<token>
    if (req.method === "GET" && urlPath.startsWith("/call/")) {
      const token = decodeURIComponent(urlPath.slice("/call/".length)).trim();
      const ticketId = callTokens.get(token);
      const ticket = ticketId ? activeTickets.get(ticketId) : null;

      if (!ticket || ticket.closed || ticket.mode !== TICKET_MODE.CALL) {
        res.writeHead(410, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderCallClosedHtml(botName, "Este enlace de llamada ha caducado o tu ticket de ayuda ya se cerró. Escribe !help en WhatsApp si necesitas abrir otro."));
        return true;
      }

      scheduleTimeout(ticket);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderVoiceCallHtml({ token, ticketId: ticket.id, botName }));
      return true;
    }

    // POST /api/call/<token>/<action>
    if (req.method === "POST" && urlPath.startsWith("/api/call/")) {
      const rest = urlPath.slice("/api/call/".length).split("/").filter(Boolean);
      const token = decodeURIComponent(rest[0] || "").trim();
      const action = (rest[1] || "").trim();

      const ticketId = callTokens.get(token);
      const ticket = ticketId ? activeTickets.get(ticketId) : null;

      if (!ticket || ticket.closed || ticket.mode !== TICKET_MODE.CALL) {
        sendJson(res, 410, { ok: false, closed: true, error: "Ticket cerrado" });
        return true;
      }

      if (action === "end") {
        await closeHelpTicket(ticket, "hangup");
        sendJson(res, 200, { ok: true, closed: true });
        return true;
      }

      if (action === "message") {
        scheduleTimeout(ticket);
        let payload;
        try {
          payload = await readJsonBody(req, 64 * 1024);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err.message });
          return true;
        }
        const text = String((payload && payload.text) || "").trim();
        if (!text) {
          sendJson(res, 400, { ok: false, error: "Texto vacío" });
          return true;
        }
        const aiRes = await askBotSupportAI({
          userKey: ticket.aiUserKey,
          userText: text,
          botName,
          voiceMode: true
        });
        if (!aiRes.ok) {
          if (aiRes.quotaExhausted) {
            await closeHelpTicket(ticket, "replaced");
            sendJson(res, 410, { ok: false, closed: true, error: "Asistente IA no disponible temporalmente." });
            return true;
          }
          sendJson(res, 502, { ok: false, error: "No pude generar respuesta ahora mismo." });
          return true;
        }
        sendJson(res, 200, { ok: true, reply: aiRes.reply, spokenText: aiRes.spokenText });
        return true;
      }

      if (action === "audio") {
        scheduleTimeout(ticket);
        let payload;
        try {
          payload = await readJsonBody(req, MAX_JSON_BODY_BYTES);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err.message });
          return true;
        }
        const aiRes = await askBotSupportAudioAI({
          userKey: ticket.aiUserKey,
          audioBase64: payload && payload.audioBase64,
          mimeType: payload && payload.mimeType,
          botName
        });
        if (!aiRes.ok) {
          if (aiRes.quotaExhausted) {
            await closeHelpTicket(ticket, "replaced");
            sendJson(res, 410, { ok: false, closed: true, error: "Asistente IA no disponible temporalmente." });
            return true;
          }
          sendJson(res, 502, { ok: false, error: "No pude procesar el audio." });
          return true;
        }
        sendJson(res, 200, { ok: true, reply: aiRes.reply, spokenText: aiRes.spokenText });
        return true;
      }

      sendJson(res, 404, { ok: false, error: "Acción no válida" });
      return true;
    }

    return false;
  }

  return {
    openHelpTicket,
    findHelpTicketForUser,
    closeHelpTicket,
    handlePrivateTicketMessage,
    handleCallHttpRequest,
    getActiveTicketCount: () => activeTickets.size
  };
}

module.exports = {
  createHelpTicketManager,
  TICKET_MODE
};
