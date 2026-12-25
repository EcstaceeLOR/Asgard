"use client";

import { useEffect, useRef, useState } from "react";

/** The parts of the browser's speech recognition used here. TypeScript does not ship these types. */
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function recognitionClass(): (new () => Recognition) | undefined {
  const source = window as unknown as Record<string, (new () => Recognition) | undefined>;
  return source.SpeechRecognition ?? source.webkitSpeechRecognition;
}

const problems: Record<string, string> = {
  "not-allowed": "Your browser is blocking the microphone. Allow it for this site, then try again.",
  "service-not-allowed": "Your browser does not allow voice typing here. Please type instead.",
  "audio-capture": "No microphone was found.",
  "no-speech": "I didn't hear anything. Please try again.",
  network: "Voice typing could not connect. Please try again or type instead.",
};

/** Turns speech into text using the browser itself. Asgard never receives the recording. */
export function useSpeech(text: string, setText: (value: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const current = useRef<Recognition | null>(null);

  useEffect(() => {
    setSupported(recognitionClass() !== undefined);
    return () => current.current?.abort();
  }, []);

  function start() {
    const Recognizer = recognitionClass();
    if (!Recognizer || current.current) return;
    const recognition = new Recognizer();
    const before = text.trim();
    recognition.lang = navigator.language.startsWith("en") ? navigator.language : "en-US";
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      const heard = Array.from(event.results, (result) => result[0]?.transcript ?? "").join("").trim();
      setText([before, heard].filter(Boolean).join(" ").slice(0, 500));
    };
    recognition.onerror = (event) => {
      if (event.error !== "aborted") setProblem(problems[event.error] ?? "Voice typing stopped. Please try again or type instead.");
    };
    recognition.onend = () => {
      current.current = null;
      setListening(false);
    };
    setProblem(null);
    try {
      recognition.start();
      current.current = recognition;
      setListening(true);
    } catch {
      setProblem("Voice typing could not start. Please type instead.");
    }
  }

  return { supported, listening, problem, toggle: () => (listening ? current.current?.stop() : start()) };
}

export type Speech = ReturnType<typeof useSpeech>;
