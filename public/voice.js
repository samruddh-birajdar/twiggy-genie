const $ = (s) => document.querySelector(s);
const mic = $("#mic"),
  status = $("#voiceStatus"),
  input = $("#prompt"),
  language = $("#language"),
  speaker = $("#speaker");
let active,
  readAloud = false,
  last = "",
  utterance;
export const lang = () => language.value;
function stopAudio() {
  if (utterance) {
    utterance = null;
    window.speechSynthesis?.cancel();
  }
}
export function speak(text) {
  last = text;
  if (!readAloud || !text) return;
  stopAudio();
  const hindi = /[अ-ॿ]/.test(text);
  const u = new SpeechSynthesisUtterance(
    text
      .replace(/Order ID .+$/i, "")
      .replace(/₹([\d,]+)/g, "$1 rupees")
      .replaceAll("×", " times "),
  );
  u.lang = hindi ? "hi-IN" : "en-IN";
  const voice = speechSynthesis.getVoices().find((v) => v.lang === u.lang);
  if (voice) u.voice = voice;
  u.rate = 0.96;
  u.onerror = () => {
    if (utterance === u)
      status.textContent = "Playback unavailable. Read the message above.";
  };
  utterance = u;
  speechSynthesis.speak(u);
}
speaker.disabled = !(
  "speechSynthesis" in window && "SpeechSynthesisUtterance" in window
);
speaker.onclick = () => {
  readAloud = !readAloud;
  speaker.setAttribute("aria-pressed", String(readAloud));
  speaker.textContent = readAloud ? "Sound on" : "Read aloud";
  if (readAloud) speak(last);
  else stopAudio();
};
function resetRecorder(session) {
  clearTimeout(session.timer);
  session.stream?.getTracks().forEach((t) => t.stop());
  if (active !== session) return;
  active = null;
  mic.disabled = false;
  mic.setAttribute("aria-pressed", "false");
  mic.setAttribute("aria-label", "Record voice message");
  input.readOnly = false;
  $("#send").disabled = false;
}
export function resetVoice() {
  stopAudio();
  last = "";
  if (active) {
    active.controller.abort();
    if (active.recorder?.state === "recording") active.recorder.stop();
    resetRecorder(active);
  }
  status.textContent = "";
}
window.addEventListener("pagehide", resetVoice);
mic.onclick = async () => {
  if (active) {
    if (active.recorder?.state === "recording") active.recorder.stop();
    else resetVoice();
    return;
  }
  if ($("#send").disabled) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    status.textContent =
      "Recording unavailable. Try a recent Chrome or Safari browser, or type instead.";
    return;
  }
  stopAudio();
  const s = { controller: new AbortController() };
  active = s;
  const chunks = [];
  status.textContent = "Allow microphone access to record.";
  input.readOnly = true;
  $("#send").disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (active !== s) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    s.stream = stream;
    const mimeType = [
      "audio/webm;codecs=opus",
      "audio/mp4",
      "audio/ogg;codecs=opus",
    ].find((t) => MediaRecorder.isTypeSupported(t));
    if (!mimeType) throw Error("unsupported");
    const recorder = new MediaRecorder(stream, {
      mimeType,
      audioBitsPerSecond: 48000,
    });
    s.recorder = recorder;
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onerror = () => {
      if (active === s) {
        resetVoice();
        status.textContent = "Recording failed. Try again.";
      }
    };
    recorder.onstop = async () => {
      if (active !== s) return;
      clearTimeout(s.timer);
      stream.getTracks().forEach((t) => t.stop());
      mic.disabled = true;
      mic.setAttribute("aria-pressed", "false");
      status.textContent = "Transcribing…";
      try {
        const audio = new Blob(chunks, { type: mimeType.split(";")[0] });
        if (audio.size > 1048576) throw Error("large");
        const r = await fetch(
          "/api/voice" + (lang() === "hinglish" ? "?lang=hi" : ""),
          { method: "POST", body: audio, signal: s.controller.signal },
        );
        if (!r.ok) throw Error(String(r.status));
        const { text } = await r.json();
        if (active !== s) return;
        const draft = [input.value.trim(), text].filter(Boolean).join(" ");
        if (draft.length > 500) throw Error("large");
        input.value = draft;
        status.textContent = "Review the transcript, then tap Send.";
      } catch (e) {
        if (active === s)
          status.textContent =
            e.message === "429"
              ? "Voice limit reached. Try again in a minute."
              : e.message === "large"
                ? "Try a shorter recording."
                : "Couldn’t transcribe. Try again or type.";
      } finally {
        resetRecorder(s);
      }
    };
    recorder.start();
    mic.setAttribute("aria-pressed", "true");
    mic.setAttribute("aria-label", "Stop recording");
    status.textContent = "Listening… Tap stop when done (20 seconds max).";
    s.timer = setTimeout(() => {
      if (recorder.state === "recording") recorder.stop();
    }, 20000);
  } catch (e) {
    if (active === s) {
      resetRecorder(s);
      status.textContent =
        e.name === "NotAllowedError"
          ? "Microphone blocked. Allow access or type instead."
          : "Microphone unavailable. Type instead.";
    }
  }
};
language.onchange = () => {
  const hi = lang() === "hinglish";
  input.placeholder = hi ? "Kya khana hai?" : "Tell Genie what you’re craving…";
  const labels = hi
    ? ["₹200 mein kya milega?", "Kuch spicy dikhao", "Cart dikhao"]
    : ["Under ₹200", "Something spicy", "Preview cart"];
  document
    .querySelectorAll("#suggestions button")
    .forEach((b, i) => (b.textContent = labels[i]));
};
