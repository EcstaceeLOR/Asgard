"use client";

import { Mic, Square } from "lucide-react";
import type { Speech } from "../../lib/speech";

/** Hidden in browsers that cannot turn speech into text. */
export function VoiceButton({ speech, disabled }: { speech: Speech; disabled: boolean }) {
  if (!speech.supported) return null;
  return (
    <button
      type="button" className={`voice-button${speech.listening ? " listening" : ""}`} disabled={disabled}
      aria-label={speech.listening ? "Stop listening" : "Speak your instruction"} onClick={speech.toggle}
    >
      {speech.listening ? <Square size={14} fill="currentColor" aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
    </button>
  );
}

export function VoiceStatus({ speech }: { speech: Speech }) {
  const message = speech.listening ? "Listening. Check the words, then send." : speech.problem;
  return <p className="voice-status" role="status">{message}</p>;
}
