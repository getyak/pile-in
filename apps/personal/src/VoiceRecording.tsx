import { useEffect, useRef, useState } from "react";
import { Mic, Square, X } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { matrixVoiceMaxMs } from "./matrix-contract";

const activeCaptures = new Set<Capture>();
export const isRecordingVoice = () => activeCaptures.size > 0;

type Capture = { cancel(): void; stop?(): void };

export function VoiceRecording({ testId, preferAAC, disabled, onFile, onError, onActivity }: {
  testId: string; preferAAC?: boolean; disabled?: boolean; onFile(file: File, duration: number): void; onError(message: string): void; onActivity?(active: boolean): void;
}) {
  useI18n();
  const [state, setState] = useState<"idle" | "starting" | "recording">("idle");
  const capture = useRef<Capture | null>(null);

  useEffect(() => () => capture.current?.cancel(), []);
  useEffect(() => { onActivity?.(state !== "idle"); }, [onActivity, state]);

  async function record() {
    if (capture.current || disabled) return;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const release = () => { activeCaptures.delete(current); clearTimeout(timer); stream?.getTracks().forEach(track => track.stop()); };
    const current: Capture = {
      cancel() { capture.current = null; release(); },
    };
    activeCaptures.add(current);
    capture.current = current;
    setState("starting");
    onError("");
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (capture.current !== current) { release(); return; }
      const aac = { mime: "audio/mp4;codecs=mp4a.40.2", extension: "m4a" };
      const formats = [
        ...(preferAAC ? [aac] : []),
        { mime: "audio/ogg;codecs=opus", extension: "ogg" },
        { mime: "audio/webm;codecs=opus", extension: "webm" },
        { mime: "audio/mp4", extension: "m4a" },
      ];
      // Local Mac speech recognition can open AAC recordings directly.
      const format = formats.find(({ mime }) => MediaRecorder.isTypeSupported(mime));
      if (!format) throw new Error(t("chatmedia.voice.error.device"));
      const recorder = new MediaRecorder(stream, { mimeType: format.mime, audioBitsPerSecond: 64000 });
      const chunks: Blob[] = [];
      const started = performance.now();
      current.stop = () => { if (recorder.state === "recording") recorder.stop(); };
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        release();
        if (capture.current !== current) return;
        capture.current = null;
        setState("idle");
        if (!chunks.length) { onError(t("chatmedia.voice.error.empty")); return; }
        onFile(new File(chunks, t("chatmedia.voice.fileName", { ext: format.extension }), { type: recorder.mimeType }), Math.min(matrixVoiceMaxMs, Math.round(performance.now() - started)));
      };
      recorder.onerror = () => {
        if (capture.current !== current) return;
        current.cancel();
        setState("idle");
        onError(t("chatmedia.voice.error.interrupted"));
      };
      recorder.start();
      timer = setTimeout(current.stop, matrixVoiceMaxMs);
      setState("recording");
    } catch (error) {
      if (capture.current !== current) return;
      current.cancel();
      setState("idle");
      onError(error instanceof DOMException && error.name === "NotAllowedError"
        ? t("chatmedia.voice.error.microphoneDenied") : t("chatmedia.voice.error.microphoneUnavailable"));
    }
  }

  if (state === "idle") return <button type="button" className="im-icon" title={t("chatmedia.voice.action.record")} aria-label={t("chatmedia.voice.action.record")}
    data-testid={testId} disabled={disabled} onClick={() => void record()}><Mic size={18} aria-hidden="true" /></button>;
  return <div className="im-voice-recording">
    <button type="button" className="im-icon" title={t("chatmedia.voice.action.stop")} aria-label={t("chatmedia.voice.action.stop")} data-testid={`${testId}-stop`}
      disabled={state !== "recording"} onClick={() => capture.current?.stop?.()}><Square size={15} aria-hidden="true" /></button>
    <span role="status">{state === "recording" ? t("chatmedia.voice.status.recording") : t("chatmedia.voice.status.enabling")}</span>
    <button type="button" className="im-icon" title={t("chatmedia.voice.action.cancel")} aria-label={t("chatmedia.voice.action.cancel")} data-testid={`${testId}-cancel`}
      onClick={() => { capture.current?.cancel(); setState("idle"); }}><X size={15} aria-hidden="true" /></button>
  </div>;
}
