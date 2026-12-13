/* Screen pieces shared by the card games: saved settings, speech (with pauses and
   Safari workarounds), big cards, hold-to-enlarge, panels, How to play and the
   common Menu settings. Needs shared/cards.js loaded first.

   const ui = CardUI.create({ prefix: "gin.v1.", defaults: {...} });
   ui.settings, ui.load/save, ui.speak/stopSpeech, ui.cardEl, ui.showZoom/hideZoom,
   ui.openPanel/closePanels, ui.showHelp(text), ui.applySettings(), ui.initVoices(...) */
(function (root) {
  "use strict";
  const Cards = root.Cards;

  // Settings every card game has. A game adds its own on top.
  const COMMON_DEFAULTS = {
    silent: false,           // play with no speech at all
    showInfo: null,          // show the message box? null = by screen size (hidden on phones)
    theme: "yellow",
    size: "large",
    speakCards: true,
    autoSpeak: true,
    rate: 0.85,
    voice: "",
  };

  function create(opts) {
    const prefix = opts.prefix;

    // ---------- Storage (never fatal: private mode or cleared data just means a fresh start) ----------
    function load(name, fallback) {
      try {
        const raw = localStorage.getItem(prefix + name);
        return raw ? JSON.parse(raw) : fallback;
      } catch (e) {
        return fallback;
      }
    }
    function save(name, value) {
      try { localStorage.setItem(prefix + name, JSON.stringify(value)); } catch (e) { /* ignore */ }
    }

    const defaults = Object.assign({}, COMMON_DEFAULTS, opts.defaults || {});
    const settings = Object.assign({}, defaults, load("settings", {}));

    // ---------- Speech ----------
    const synth = root.speechSynthesis;
    let voices = [];
    let voiceSelect = null;
    function loadVoices() {
      if (!synth) return;
      voices = synth.getVoices().filter((v) => /^en(-|_|$)/i.test(v.lang));
      fillVoiceSelect();
    }
    function pickVoice() {
      if (settings.voice) {
        const chosen = voices.find((v) => v.voiceURI === settings.voice);
        if (chosen) return chosen;
      }
      const good = (v) => /enhanced|premium/i.test(v.name + " " + v.voiceURI);
      const us = (v) => /en[-_]US/i.test(v.lang);
      return voices.find((v) => good(v) && us(v)) || voices.find(good) ||
        voices.find((v) => us(v) && v.default) || voices.find(us) || voices[0] || null;
    }
    /* Speak text with short pauses: it's split into pieces at the end of each sentence
       and wherever a "|" appears, and the pieces are spoken one at a time with a
       moment of silence between them (longer at slower speaking speeds). Speaking
       again cancels whatever is still queued. */
    let speechRun = 0;
    let currentUtterance = null;   // kept so the browser doesn't drop it before it ends
    function speak(text) {
      if (!synth || !text || settings.silent) return;
      const wasBusy = synth.speaking || synth.pending;
      synth.cancel();
      const run = ++speechRun;
      const parts = String(text).replace(/([.!?])\s+/g, "$1|").split("|")
        .map((s) => s.trim()).filter((s) => /[a-z0-9]/i.test(s));
      const rate = Number(settings.rate) || 0.85;
      const pause = Math.round(320 / rate);
      const v = pickVoice();
      let i = 0;
      const next = () => {
        if (run !== speechRun || i >= parts.length) return;
        const piece = parts[i++];
        const u = new SpeechSynthesisUtterance(piece);
        if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = "en-US"; }
        u.rate = rate;
        // Move on when this piece ends. Safari sometimes never reports the end, so
        // also move on after a generous estimate of how long the piece takes.
        let moved = false;
        const advance = () => {
          if (moved) return;
          moved = true;
          clearTimeout(watchdog);
          if (run === speechRun && i < parts.length) setTimeout(next, pause);
        };
        const watchdog = setTimeout(advance, 500 + (piece.length * 75) / rate);
        u.onend = advance;
        u.onerror = (e) => { if (e.error !== "interrupted" && e.error !== "canceled") advance(); };
        currentUtterance = u;
        synth.speak(u);
      };
      // Safari can silently drop speech started right after cancelling speech that
      // was still going, so give it a moment in that case.
      if (wasBusy) setTimeout(next, 120);
      else next();
    }
    // Stop talking right away (used when a screen that is reading aloud is closed).
    function stopSpeech() {
      speechRun++;
      if (synth) synth.cancel();
    }

    function fillVoiceSelect() {
      if (!voiceSelect) return;
      const opts2 = [new Option("Automatic (best available)", "")];
      for (const v of voices) opts2.push(new Option(`${v.name} (${v.lang})`, v.voiceURI));
      voiceSelect.replaceChildren(...opts2);
      voiceSelect.value = voices.some((v) => v.voiceURI === settings.voice) ? settings.voice : "";
    }
    // Wire up the Menu's voice list and Test voice button.
    function initVoices(select, testButton, testPhrase) {
      voiceSelect = select;
      select.addEventListener("change", (e) => {
        settings.voice = e.target.value;
        save("settings", settings);
        speak("Hello! This is how I sound.");
      });
      if (testButton) testButton.addEventListener("click", () => speak("Hello! This is how I sound. " + (testPhrase || "")));
      if (synth) {
        loadVoices();
        if (typeof synth.addEventListener === "function") synth.addEventListener("voiceschanged", loadVoices);
        else synth.onvoiceschanged = loadVoices;
      } else {
        fillVoiceSelect();
      }
    }

    // ---------- Cards ----------
    function cardEl(c, cls) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `card s${Cards.suit(c)}` + (cls ? " " + cls : "");
      const r = document.createElement("span");
      r.className = "rank";
      r.textContent = Cards.RANK_LABELS[Cards.rank(c)];
      const s = document.createElement("span");
      s.className = "suit";
      s.textContent = Cards.SUIT_SYMBOLS[Cards.suit(c)] + Cards.VS;
      b.append(r, s);
      b.setAttribute("aria-label", Cards.cardName(c));
      return b;
    }

    // ---------- Holding a card shows a big copy of it ----------
    let zoomTimer = null;
    function showZoom(c, el) {
      clearTimeout(zoomTimer);
      zoomTimer = setTimeout(() => {
        let z = document.getElementById("zoom");
        if (!z) {
          z = document.createElement("div");
          z.id = "zoom";
          z.setAttribute("aria-hidden", "true");
          document.body.appendChild(z);
        }
        const big = cardEl(c, "zoomed");
        z.replaceChildren(big);
        z.hidden = false;
        // Above the finger if there's room, otherwise below it.
        const r = el.getBoundingClientRect();
        const zw = big.offsetWidth, zh = big.offsetHeight;
        const left = Math.max(8, Math.min(root.innerWidth - zw - 8, r.left + r.width / 2 - zw / 2));
        let top = r.top - zh - 16;
        if (top < 8) top = Math.min(root.innerHeight - zh - 8, r.bottom + 16);
        z.style.left = left + "px";
        z.style.top = Math.max(8, top) + "px";
      }, 140);
    }
    function hideZoom() {
      clearTimeout(zoomTimer);
      const z = document.getElementById("zoom");
      if (z) z.hidden = true;
    }
    root.addEventListener("pointerup", hideZoom);
    root.addEventListener("pointercancel", hideZoom);
    root.addEventListener("scroll", hideZoom, true);

    // ---------- Panels ----------
    function openPanel(id) {
      closePanels();
      const p = document.getElementById(id);
      p.hidden = false;
      p.scrollTop = 0;
    }
    function closePanels() {
      for (const p of document.querySelectorAll(".panel")) p.hidden = true;
    }

    // How to play: shown on screen in large type as well as read aloud, so the
    // button visibly does something even when the sound is off.
    function showHelp(text) {
      let panel = document.getElementById("panel-help");
      if (!panel) {
        panel = document.createElement("div");
        panel.id = "panel-help";
        panel.className = "panel";
        panel.hidden = true;
        const body = document.createElement("div");
        body.className = "panel-body";
        const head = document.createElement("div");
        head.className = "panel-head";
        const h = document.createElement("h2");
        h.textContent = "How to play";
        const close = document.createElement("button");
        close.type = "button";
        close.className = "big-btn close";
        close.textContent = "Close";
        close.addEventListener("click", () => { stopSpeech(); openPanel("panel-menu"); });
        head.append(h, close);
        const again = document.createElement("button");
        again.type = "button";
        again.className = "big-btn wide speech-only";
        again.textContent = "🔊 Read it to me";
        again.addEventListener("click", () => speak(text));
        const body2 = document.createElement("div");
        body2.className = "help-text";
        for (const sentence of text.replace(/([.!?])\s+/g, "$1\n").split("\n")) {
          const p = document.createElement("p");
          p.textContent = sentence;
          body2.appendChild(p);
        }
        body.append(head, again, body2);
        panel.appendChild(body);
        document.body.appendChild(panel);
      }
      openPanel("panel-help");
      speak(text);
    }

    // ---------- Settings ----------
    // Theme, size, silent mode and the pressed state of every Menu choice.
    function applySettings() {
      const rootEl = document.documentElement;
      rootEl.dataset.silent = String(!!settings.silent);
      rootEl.dataset.theme = settings.theme;
      rootEl.dataset.size = settings.size;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = settings.theme === "light" ? "#ffffff" : "#000000";
      for (const group of document.querySelectorAll(".choices[data-setting]")) {
        const cur = String(settings[group.dataset.setting]);
        for (const b of group.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.value === cur));
      }
    }

    /* Menu choice buttons (<div class="choices" data-setting="key"> with
       data-value buttons). Saves the value, then calls onChange(key, value, button);
       if onChange returns false, the standard spoken confirmation is skipped. */
    function wireChoices(onChange) {
      for (const g of document.querySelectorAll(".choices[data-setting]")) {
        g.addEventListener("click", (e) => {
          const btn = e.target.closest("button[data-value]");
          if (!btn) return;
          const key = btn.parentElement.dataset.setting;
          let value = btn.dataset.value;
          if (value === "true" || value === "false") value = value === "true";
          else if (typeof defaults[key] === "number") value = Number(value);
          settings[key] = value;
          save("settings", settings);
          applySettings();
          const handled = onChange ? onChange(key, value, btn) : undefined;
          if (handled === false) return;
          if (key === "silent") { if (value) stopSpeech(); else speak("Speech is on."); }
          else if (key === "rate") speak("This is the new speaking speed.");
          else speak(btn.textContent.replace(/[🔊🔇]/gu, "").trim());
        });
      }
    }

    function registerServiceWorker() {
      if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
        navigator.serviceWorker.register("sw.js").catch(() => {});
      }
    }

    return {
      settings, defaults, load, save,
      speak, stopSpeech, initVoices,
      cardEl, showZoom, hideZoom,
      openPanel, closePanels, showHelp,
      applySettings, wireChoices, registerServiceWorker,
    };
  }

  root.CardUI = { create, COMMON_DEFAULTS };
})(this);
