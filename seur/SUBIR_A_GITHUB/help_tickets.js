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
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#0a0a0c" />
  <title>Llamada finalizada — ${safeBot}</title>
  <style>
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", system-ui, sans-serif;
      background: radial-gradient(circle at 50% 20%, #1c1f2b 0%, #0a0a0c 72%);
      color: #ffffff;
      min-height: 100dvh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      text-align: center;
    }
    .card {
      background: rgba(255, 255, 255, 0.08);
      backdrop-filter: blur(28px);
      -webkit-backdrop-filter: blur(28px);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 28px;
      padding: 36px 28px;
      max-width: 360px;
      width: 100%;
    }
    .icon-circle {
      width: 68px;
      height: 68px;
      border-radius: 50%;
      background: rgba(255, 59, 48, 0.18);
      color: #ff453a;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 18px;
    }
    h1 { font-size: 1.35rem; font-weight: 600; letter-spacing: -0.02em; margin: 0 0 10px; }
    p { color: rgba(255, 255, 255, 0.68); font-size: 0.94rem; line-height: 1.5; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon-circle" aria-hidden="true">
      <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 0 1 0-1.41C3.37 8.77 7.46 7 12 7s8.63 1.77 11.71 4.67c.39.39.39 1.02 0 1.41l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.1-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/>
      </svg>
    </div>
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
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
  <meta name="theme-color" content="#0d1017" />
  <title>${safeBot} — Llamada</title>
  <style>
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body { height: 100%; margin: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", system-ui, sans-serif;
      background:
        radial-gradient(circle at 20% 15%, rgba(62, 92, 168, 0.42) 0%, transparent 50%),
        radial-gradient(circle at 80% 30%, rgba(44, 62, 108, 0.38) 0%, transparent 52%),
        radial-gradient(circle at 50% 85%, rgba(28, 35, 58, 0.65) 0%, transparent 60%),
        #0b0d12;
      color: #ffffff;
      min-height: 100dvh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-between;
      padding: max(28px, env(safe-area-inset-top)) 24px max(34px, env(safe-area-inset-bottom));
      overflow: hidden;
    }

    .top-section {
      width: 100%;
      max-width: 390px;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      margin-top: 8px;
    }
    .call-meta {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 0.85rem;
      font-weight: 500;
      color: rgba(255, 255, 255, 0.68);
      letter-spacing: 0.01em;
      font-variant-numeric: tabular-nums;
    }
    .live-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #30d158;
      display: none;
    }
    .live-dot.on { display: inline-block; }

    .caller-name {
      margin: 6px 0 0;
      font-size: 1.9rem;
      font-weight: 600;
      letter-spacing: -0.025em;
      line-height: 1.15;
    }
    .ticket-sub {
      margin-top: 6px;
      font-size: 0.82rem;
      color: rgba(255, 255, 255, 0.5);
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }

    .avatar-stage {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      margin: 18px 0 10px;
    }
    .avatar-ring {
      position: relative;
      width: 112px;
      height: 112px;
      border-radius: 50%;
      background: linear-gradient(160deg, rgba(255,255,255,0.18), rgba(255,255,255,0.06));
      border: 1px solid rgba(255,255,255,0.18);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #ffffff;
      transition: transform 0.25s ease, box-shadow 0.3s ease;
    }
    .avatar-ring.listening {
      box-shadow: 0 0 0 0 rgba(48, 209, 88, 0.45);
      animation: iosPulseGreen 1.6s infinite;
    }
    .avatar-ring.thinking {
      box-shadow: 0 0 0 0 rgba(255, 255, 255, 0.32);
      animation: iosPulseSoft 1.15s infinite;
    }
    .avatar-ring.speaking {
      box-shadow: 0 0 0 0 rgba(10, 132, 255, 0.5);
      animation: iosPulseBlue 1.25s infinite;
    }
    @keyframes iosPulseGreen {
      0% { box-shadow: 0 0 0 0 rgba(48, 209, 88, 0.45); transform: scale(1); }
      70% { box-shadow: 0 0 0 26px rgba(48, 209, 88, 0); transform: scale(1.03); }
      100% { box-shadow: 0 0 0 0 rgba(48, 209, 88, 0); transform: scale(1); }
    }
    @keyframes iosPulseBlue {
      0% { box-shadow: 0 0 0 0 rgba(10, 132, 255, 0.5); transform: scale(1); }
      70% { box-shadow: 0 0 0 26px rgba(10, 132, 255, 0); transform: scale(1.03); }
      100% { box-shadow: 0 0 0 0 rgba(10, 132, 255, 0); transform: scale(1); }
    }
    @keyframes iosPulseSoft {
      0% { box-shadow: 0 0 0 0 rgba(255, 255, 255, 0.28); transform: scale(1); }
      70% { box-shadow: 0 0 0 22px rgba(255, 255, 255, 0); transform: scale(1.02); }
      100% { box-shadow: 0 0 0 0 rgba(255, 255, 255, 0); transform: scale(1); }
    }

    .wave-bars {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      height: 36px;
    }
    .wave-bars span {
      width: 4px;
      height: 12px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.88);
      transition: height 0.2s ease;
    }
    .avatar-ring.listening .wave-bars span,
    .avatar-ring.speaking .wave-bars span {
      animation: waveBounce 0.9s ease-in-out infinite;
    }
    .avatar-ring.listening .wave-bars span:nth-child(2),
    .avatar-ring.speaking .wave-bars span:nth-child(2) { animation-delay: 0.12s; }
    .avatar-ring.listening .wave-bars span:nth-child(3),
    .avatar-ring.speaking .wave-bars span:nth-child(3) { animation-delay: 0.24s; }
    .avatar-ring.listening .wave-bars span:nth-child(4),
    .avatar-ring.speaking .wave-bars span:nth-child(4) { animation-delay: 0.36s; }
    .avatar-ring.listening .wave-bars span:nth-child(5),
    .avatar-ring.speaking .wave-bars span:nth-child(5) { animation-delay: 0.48s; }
    @keyframes waveBounce {
      0%, 100% { height: 10px; opacity: 0.6; }
      50% { height: 34px; opacity: 1; }
    }

    .status-text {
      margin-top: 12px;
      font-size: 0.9rem;
      color: rgba(255, 255, 255, 0.72);
      min-height: 20px;
      text-align: center;
    }

    .transcript {
      width: 100%;
      max-width: 390px;
      flex: 1;
      min-height: 76px;
      max-height: 26dvh;
      overflow-y: auto;
      background: rgba(255, 255, 255, 0.06);
      backdrop-filter: blur(22px);
      -webkit-backdrop-filter: blur(22px);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 22px;
      padding: 12px;
      margin: 8px 0 14px;
      display: none;
      flex-direction: column;
      gap: 8px;
      scrollbar-width: none;
    }
    .transcript::-webkit-scrollbar { display: none; }
    .transcript.visible { display: flex; }
    .msg {
      padding: 9px 13px;
      border-radius: 18px;
      font-size: 0.87rem;
      line-height: 1.38;
      max-width: 86%;
      word-wrap: break-word;
    }
    .msg.bot {
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
      align-self: flex-start;
      border-bottom-left-radius: 6px;
    }
    .msg.user {
      background: #0a84ff;
      color: #ffffff;
      align-self: flex-end;
      border-bottom-right-radius: 6px;
    }

    .bottom-dock {
      width: 100%;
      max-width: 340px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 18px;
    }

    /* Pre-call iPhone answer layout */
    .precall-actions {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-around;
      padding: 8px 10px 6px;
    }
    .ios-btn-col {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
    }
    .ios-label {
      font-size: 0.78rem;
      font-weight: 500;
      color: rgba(255, 255, 255, 0.86);
      letter-spacing: 0.01em;
    }
    .ios-circle {
      width: 72px;
      height: 72px;
      border-radius: 50%;
      border: none;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      color: #ffffff;
      background: rgba(255, 255, 255, 0.15);
      backdrop-filter: blur(24px);
      -webkit-backdrop-filter: blur(24px);
      transition: transform 0.12s ease, background 0.2s ease, color 0.2s ease;
    }
    .ios-circle:active { transform: scale(0.92); }
    .ios-circle.toggled {
      background: #ffffff;
      color: #0b0d12;
    }
    .ios-circle.accept {
      width: 76px;
      height: 76px;
      background: #30d158;
      color: #ffffff;
      box-shadow: 0 12px 28px rgba(48, 209, 88, 0.35);
    }
    .ios-circle.decline,
    .ios-circle.hangup {
      width: 76px;
      height: 76px;
      background: #ff3b30;
      color: #ffffff;
      box-shadow: 0 12px 28px rgba(255, 59, 48, 0.38);
    }

    /* Active call iPhone 3-button row + red hangup below */
    .active-controls {
      display: none;
      width: 100%;
      flex-direction: column;
      align-items: center;
      gap: 22px;
    }
    .active-controls.visible { display: flex; }
    .ios-grid {
      width: 100%;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      justify-items: center;
      gap: 14px;
    }

    .ptt-pill {
      display: none;
      width: 100%;
      padding: 13px 18px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: rgba(255, 255, 255, 0.14);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      color: #ffffff;
      font-size: 0.92rem;
      font-weight: 500;
      cursor: pointer;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }
    .ptt-pill.visible { display: inline-flex; }
    .ptt-pill.recording {
      background: #30d158;
      border-color: #30d158;
    }

    .text-bar {
      display: none;
      width: 100%;
      gap: 8px;
      align-items: center;
      background: rgba(255, 255, 255, 0.1);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 999px;
      padding: 5px 5px 5px 16px;
    }
    .text-bar.visible { display: flex; }
    .text-bar input {
      flex: 1;
      border: none;
      outline: none;
      background: transparent;
      color: #ffffff;
      font-size: 0.92rem;
    }
    .text-bar input::placeholder { color: rgba(255, 255, 255, 0.48); }
    .send-icon-btn {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      border: none;
      background: #0a84ff;
      color: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }

    .ended-card {
      display: none;
      width: 100%;
      text-align: center;
      background: rgba(255, 255, 255, 0.08);
      backdrop-filter: blur(24px);
      -webkit-backdrop-filter: blur(24px);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 22px;
      padding: 20px 18px;
    }
    .ended-card.visible { display: block; }
    .ended-card strong { font-size: 1rem; font-weight: 600; display: block; }
    .ended-card p { margin: 6px 0 0; font-size: 0.86rem; color: rgba(255, 255, 255, 0.65); line-height: 1.45; }
  </style>
</head>
<body>
  <div class="top-section">
    <div class="call-meta">
      <span class="live-dot" id="liveDot"></span>
      <span id="timer">Llamada de soporte</span>
    </div>
    <h1 class="caller-name">${safeBot}</h1>
    <div class="ticket-sub">Ticket ${safeTicket}</div>

    <div class="avatar-stage">
      <div class="avatar-ring" id="orb">
        <div class="wave-bars" aria-hidden="true">
          <span></span><span></span><span></span><span></span><span></span>
        </div>
      </div>
      <div class="status-text" id="status">Pulsa aceptar para iniciar la llamada</div>
    </div>
  </div>

  <div class="transcript" id="transcript"></div>

  <div class="bottom-dock">
    <!-- Pre-call iPhone incoming/connect controls -->
    <div class="precall-actions" id="precallActions">
      <div class="ios-btn-col">
        <button class="ios-circle decline" id="declineBtn" aria-label="Cancelar llamada">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 0 1 0-1.41C3.37 8.77 7.46 7 12 7s8.63 1.77 11.71 4.67c.39.39.39 1.02 0 1.41l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.1-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/>
          </svg>
        </button>
        <span class="ios-label">Cancelar</span>
      </div>
      <div class="ios-btn-col">
        <button class="ios-circle accept" id="startBtn" aria-label="Iniciar llamada">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor">
            <path d="M20.01 15.38c-1.23 0-2.42-.2-3.53-.56a.977.977 0 0 0-1.01.24l-1.57 1.97c-2.83-1.35-5.48-3.9-6.89-6.83l1.95-1.66c.27-.28.35-.67.24-1.02-.37-1.11-.56-2.3-.56-3.53 0-.54-.45-.99-.99-.99H4.19C3.65 3 3 3.24 3 3.99 3 13.28 10.73 21 20.01 21c.71 0 .99-.63.99-1.18v-3.45c0-.54-.45-.99-.99-.99z"/>
          </svg>
        </button>
        <span class="ios-label">Aceptar</span>
      </div>
    </div>

    <!-- Push-to-talk fallback for browsers without Web Speech API -->
    <button class="ptt-pill" id="pttBtn" type="button">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/>
        <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
        <line x1="12" y1="19" x2="12" y2="22"/>
      </svg>
      <span id="pttLabel">Pulsar para hablar</span>
    </button>

    <!-- Optional text input toggled by Teclado button -->
    <form class="text-bar" id="textForm">
      <input id="textInput" type="text" placeholder="Escribe tu duda..." autocomplete="off" />
      <button class="send-icon-btn" type="submit" aria-label="Enviar">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <line x1="12" y1="19" x2="12" y2="5"/>
          <polyline points="5 12 12 5 19 12"/>
        </svg>
      </button>
    </form>

    <!-- Active iPhone call controls -->
    <div class="active-controls" id="callActions">
      <div class="ios-grid">
        <div class="ios-btn-col">
          <button class="ios-circle" id="micBtn" type="button" aria-label="Silenciar micrófono">
            <svg id="micIconOn" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/>
              <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
              <line x1="12" y1="19" x2="12" y2="22"/>
            </svg>
            <svg id="micIconOff" style="display:none" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="2" y1="2" x2="22" y2="22"/>
              <path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/>
              <path d="M5 10v2a7 7 0 0 0 12 5"/>
              <path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/>
              <path d="M9 9v3a3 3 0 0 0 5.12 2.12"/>
              <line x1="12" y1="19" x2="12" y2="22"/>
            </svg>
          </button>
          <span class="ios-label" id="micLabel">Silenciar</span>
        </div>

        <div class="ios-btn-col">
          <button class="ios-circle" id="chatToggleBtn" type="button" aria-label="Mostrar teclado">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
            </svg>
          </button>
          <span class="ios-label">Teclado</span>
        </div>

        <div class="ios-btn-col">
          <button class="ios-circle toggled" id="speakerBtn" type="button" aria-label="Altavoz">
            <svg id="spkIconOn" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
              <path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>
            </svg>
            <svg id="spkIconOff" style="display:none" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
              <line x1="23" y1="9" x2="17" y2="15"/>
              <line x1="17" y1="9" x2="23" y2="15"/>
            </svg>
          </button>
          <span class="ios-label">Altavoz</span>
        </div>
      </div>

      <div class="ios-btn-col">
        <button class="ios-circle hangup" id="hangupBtn" type="button" aria-label="Colgar llamada">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 0 1 0-1.41C3.37 8.77 7.46 7 12 7s8.63 1.77 11.71 4.67c.39.39.39 1.02 0 1.41l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.1-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/>
          </svg>
        </button>
      </div>
    </div>

    <div class="ended-card" id="endedBox">
      <strong>Llamada finalizada</strong>
      <p>Tu ticket de ayuda (${safeTicket}) se ha cerrado automáticamente en WhatsApp.</p>
    </div>
  </div>

  <script>
    (function () {
      const TOKEN = ${JSON.stringify(safeToken)};
      const BOT_NAME = ${JSON.stringify(safeBot)};

      const orbEl = document.getElementById("orb");
      const statusEl = document.getElementById("status");
      const timerEl = document.getElementById("timer");
      const liveDot = document.getElementById("liveDot");
      const transcriptEl = document.getElementById("transcript");
      const precallActions = document.getElementById("precallActions");
      const startBtn = document.getElementById("startBtn");
      const declineBtn = document.getElementById("declineBtn");
      const callActions = document.getElementById("callActions");
      const micBtn = document.getElementById("micBtn");
      const micIconOn = document.getElementById("micIconOn");
      const micIconOff = document.getElementById("micIconOff");
      const micLabel = document.getElementById("micLabel");
      const chatToggleBtn = document.getElementById("chatToggleBtn");
      const speakerBtn = document.getElementById("speakerBtn");
      const spkIconOn = document.getElementById("spkIconOn");
      const spkIconOff = document.getElementById("spkIconOff");
      const hangupBtn = document.getElementById("hangupBtn");
      const pttBtn = document.getElementById("pttBtn");
      const pttLabel = document.getElementById("pttLabel");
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
      let textBarOpen = false;
      let isBusy = false;
      let startedAt = 0;
      let timerInterval = null;

      function setOrbState(state, text) {
        orbEl.className = "avatar-ring" + (state ? " " + state : "");
        statusEl.textContent = text || "";
      }

      function addBubble(who, text) {
        transcriptEl.classList.add("visible");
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
        timerEl.textContent = mm + ":" + ss;
      }

      function syncMicUi() {
        // On iPhone, "Silenciar" lights up white when muted
        micBtn.classList.toggle("toggled", !micEnabled);
        micIconOn.style.display = micEnabled ? "block" : "none";
        micIconOff.style.display = micEnabled ? "none" : "block";
        micLabel.textContent = micEnabled ? "Silenciar" : "Silenciado";
      }

      function syncSpeakerUi() {
        speakerBtn.classList.toggle("toggled", speakerEnabled);
        spkIconOn.style.display = speakerEnabled ? "block" : "none";
        spkIconOff.style.display = speakerEnabled ? "none" : "block";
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
          setOrbState("speaking", "Hablando");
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
          setOrbState("", "Pulsa el botón para hablar");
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
              if (callActive && !isBusy) setOrbState("listening", "Escuchando");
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
                micEnabled = false;
                syncMicUi();
                setOrbState("", "Sin permiso de micrófono. Usa el teclado.");
                textBarOpen = true;
                textForm.classList.add("visible");
                chatToggleBtn.classList.add("toggled");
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
        setOrbState("thinking", "Pensando");

        try {
          const resp = await fetch("/api/call/" + encodeURIComponent(TOKEN) + "/message", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: clean })
          });
          const data = await resp.json().catch(() => null);
          if (resp.status === 410 || (data && data.closed)) {
            finishCallUi("El ticket de ayuda ya está cerrado");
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
            pttLabel.textContent = "Detener y enviar";
            setOrbState("listening", "Grabando");
          } catch (_) {
            setOrbState("", "No se pudo acceder al micrófono. Usa el teclado.");
          }
        } else {
          isRecordingAudio = false;
          pttBtn.classList.remove("recording");
          pttLabel.textContent = "Pulsar para hablar";
          if (mediaRecorder && mediaRecorder.state !== "inactive") {
            mediaRecorder.stop();
          }
        }
      }

      async function sendAudioBlob(blob) {
        isBusy = true;
        setOrbState("thinking", "Procesando audio");
        addBubble("user", "Mensaje de voz enviado");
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
            finishCallUi("El ticket de ayuda ya está cerrado");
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
        liveDot.classList.remove("on");
        precallActions.style.display = "none";
        callActions.classList.remove("visible");
        pttBtn.classList.remove("visible");
        textForm.classList.remove("visible");
        endedBox.classList.add("visible");
        timerEl.textContent = "Llamada finalizada";
        setOrbState("", msg || "Ticket cerrado automáticamente");
      }

      startBtn.addEventListener("click", () => {
        callActive = true;
        startedAt = Date.now();
        precallActions.style.display = "none";
        callActions.classList.add("visible");
        liveDot.classList.add("on");
        if (!SpeechRecognition) {
          pttBtn.classList.add("visible");
        }
        syncMicUi();
        syncSpeakerUi();
        updateTimer();
        timerInterval = setInterval(updateTimer, 1000);

        const greeting = "Hola, soy el asistente de " + BOT_NAME + ". ¿Qué duda tienes sobre el bot?";
        addBubble("bot", greeting);
        speakText(greeting, () => {
          if (callActive && !callEnded && micEnabled) startListening();
        });
      });

      declineBtn.addEventListener("click", () => {
        notifyHangup(false);
        finishCallUi("Llamada cancelada");
      });

      micBtn.addEventListener("click", () => {
        micEnabled = !micEnabled;
        syncMicUi();
        if (micEnabled) {
          startListening();
        } else {
          stopListening();
          setOrbState("", "Micrófono silenciado");
        }
      });

      chatToggleBtn.addEventListener("click", () => {
        textBarOpen = !textBarOpen;
        chatToggleBtn.classList.toggle("toggled", textBarOpen);
        textForm.classList.toggle("visible", textBarOpen);
        if (textBarOpen) textInput.focus();
      });

      speakerBtn.addEventListener("click", () => {
        speakerEnabled = !speakerEnabled;
        syncSpeakerUi();
        if (!speakerEnabled && "speechSynthesis" in window) {
          try { window.speechSynthesis.cancel(); } catch (_) {}
        }
      });

      pttBtn.addEventListener("click", togglePttRecording);

      hangupBtn.addEventListener("click", () => {
        notifyHangup(false);
        finishCallUi("Has colgado la llamada");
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

  async function closeAllTickets(reason = "stopped") {
    const list = Array.from(activeTickets.values());
    let closedCount = 0;
    for (const t of list) {
      const ok = await closeHelpTicket(t, reason);
      if (ok) closedCount += 1;
    }
    return closedCount;
  }

  return {
    openHelpTicket,
    findHelpTicketForUser,
    closeHelpTicket,
    closeAllTickets,
    handlePrivateTicketMessage,
    handleCallHttpRequest,
    getActiveTicketCount: () => activeTickets.size
  };
}

module.exports = {
  createHelpTicketManager,
  TICKET_MODE
};
