import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useRef, useState } from "react";
import { getTranscriber, type Transcriber } from "./nativeTranscription";

export type DictationState = "unavailable" | "idle" | "recording" | "transcribing";

const MAX_SECONDS = 5 * 60; // same cap as T3

/**
 * Tap mic -> record (expo-audio) -> tap again -> on-device transcription ->
 * `onText(text)`. Hidden when the device has no on-device speech.
 */
export function useDictation(onText: (text: string) => void) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [transcriber, setTranscriber] = useState<Transcriber | null>(null);
  const [state, setState] = useState<DictationState>("unavailable");
  const [error, setError] = useState<string | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  useEffect(() => {
    let alive = true;
    void getTranscriber()
      .catch(() => null)
      .then((t) => {
        if (!alive) return;
        setTranscriber(t);
        setState(t ? "idle" : "unavailable");
      });
    return () => {
      alive = false;
    };
  }, []);

  const start = useCallback(async () => {
    if (!transcriber || state !== "idle") return;
    setError(null);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) throw new Error("Microphone access is off. Turn it on in Settings to dictate.");
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      void transcriber.prepare().catch(() => {}); // warm the model while the user speaks
      await recorder.prepareToRecordAsync();
      recorder.record({ forDuration: MAX_SECONDS });
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      setState("recording");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("idle");
    }
  }, [recorder, state, transcriber]);

  const finish = useCallback(
    async (keep: boolean) => {
      if (state !== "recording" || !transcriber) return;
      setState(keep ? "transcribing" : "idle");
      try {
        await recorder.stop();
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        const uri = recorder.uri;
        if (!keep || !uri) return;
        const text = (await transcriber.transcribe(uri)).trim();
        if (text) onTextRef.current(text);
        else setError("No speech was detected.");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Dictation failed.");
      } finally {
        setState("idle");
      }
    },
    [recorder, state, transcriber],
  );

  return {
    state,
    error,
    clearError: () => setError(null),
    start,
    stop: () => finish(true),
    cancel: () => finish(false),
  };
}
