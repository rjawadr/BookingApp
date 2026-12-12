import { useEffect, useRef, useState } from 'react';

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechCtor = new () => SpeechRecognitionInstance;

export type VoiceLang = 'en-PK' | 'ur-PK';

export function useVoiceSearch(onResult: (text: string) => void, onError?: (message: string) => void) {
  const [online, setOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [listening, setListening] = useState(false);
  const [lang, setLang] = useState<VoiceLang>('en-PK');
  const recRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      recRef.current?.stop();
    };
  }, []);

  const SR =
    typeof window !== 'undefined'
      ? ((window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor })
          .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: SpeechCtor }).webkitSpeechRecognition)
      : undefined;

  const supported = Boolean(SR) && online;

  const stop = () => {
    recRef.current?.stop();
    setListening(false);
  };

  const start = () => {
    if (!SR || !online) return;
    if (listening) {
      stop();
      return;
    }
    try {
      const rec = new SR();
      rec.lang = lang;
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        const transcript = e.results[0]?.[0]?.transcript?.trim();
        if (transcript) onResult(transcript);
      };
      rec.onerror = () => {
        setListening(false);
        onError?.('Voice input did not catch that — try typing or tapping mic again');
      };
      rec.onend = () => setListening(false);
      recRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      onError?.('Voice search could not start');
    }
  };

  return { supported, listening, lang, setLang, start, stop };
}
