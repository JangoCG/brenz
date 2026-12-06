/**
 * On-device speech-to-text via modules/brenz-voice-transcription (forked from
 * T3 Code's t3-voice-transcription, MIT). iOS 26+: Apple SpeechAnalyzer.
 * Android 12+: Google on-device speech recognition. Audio never leaves the phone.
 */
import { requireOptionalNativeModule } from "expo";
import { Platform, Settings } from "react-native";

interface NativeVoiceModule {
  // iOS
  isAppleSpeechAvailable?: () => boolean;
  prepareAppleSpeech?: (locale: string) => Promise<string | null>;
  transcribeWithAppleSpeech?: (uri: string, locale: string) => Promise<string>;
  // Android
  checkAvailability?: () => Promise<boolean>;
  prepare?: (id: number) => Promise<{ locale: string; mode: number }>;
  transcribe?: (id: number, uri: string, locale: string, mode: number) => Promise<string>;
  cancel?: (id: number) => Promise<void>;
}

const native = Platform.OS === "web" ? null : requireOptionalNativeModule<NativeVoiceModule>("BrenzVoiceTranscription");

export interface Transcriber {
  /** Downloads the language model if needed. Call when recording starts, so it is ready at stop. */
  prepare(): Promise<void>;
  transcribe(uri: string): Promise<string>;
}

function preferredLocales(): string[] {
  const apple = Platform.OS === "ios" ? (Settings.get("AppleLanguages") as unknown) : null;
  const list = Array.isArray(apple) ? apple.filter((l): l is string => typeof l === "string" && l.length > 0) : [];
  return [...new Set([...list, Intl.DateTimeFormat().resolvedOptions().locale])];
}

let nextId = 0;

/** Null when this device/build has no on-device speech (Expo Go, web, iOS < 26, Android < 12). */
export async function getTranscriber(): Promise<Transcriber | null> {
  if (!native) return null;
  if (Platform.OS === "ios") {
    if (!native.isAppleSpeechAvailable?.()) return null;
    let locale: Promise<string> | null = null;
    const prepare = () =>
      (locale ??= (async () => {
        for (const candidate of preferredLocales()) {
          const supported = await native.prepareAppleSpeech!(candidate);
          if (supported) return supported;
        }
        throw new Error("On-device dictation does not support any of your languages.");
      })().catch((error) => {
        locale = null;
        throw error;
      }));
    return {
      prepare: async () => void (await prepare()),
      transcribe: async (uri) => native.transcribeWithAppleSpeech!(uri, await prepare()),
    };
  }
  if (Platform.OS === "android") {
    if (!(await native.checkAvailability?.().catch(() => false))) return null;
    let prepared: Promise<{ locale: string; mode: number }> | null = null;
    const prepare = () =>
      (prepared ??= native.prepare!(++nextId).catch((error) => {
        prepared = null;
        throw error;
      }));
    return {
      prepare: async () => void (await prepare()),
      transcribe: async (uri) => {
        const { locale, mode } = await prepare();
        return native.transcribe!(++nextId, uri, locale, mode);
      },
    };
  }
  return null;
}
