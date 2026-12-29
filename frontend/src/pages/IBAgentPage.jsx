import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mic, MicOff, PhoneOff, Volume2, VolumeX, RotateCcw, Wrench, ArrowUp } from 'lucide-react';
import {
  getAuthToken,
  getCurrentUser,
  getAgentSessions,
  getAgentMessages,
  sendAgentMessage,
} from '../services/api';
import notify from '../services/notify';

const QUICK_PROMPTS = [
  'List plans',
  'Quote IB Billing Core yearly US discount SAVE20',
  'My subscriptions',
  'My invoices',
  'Check discount SAVE20',
];

const WAVE_HEIGHTS = [
  4, 6, 10, 14, 22, 12, 28, 18, 36, 20, 44, 22, 30, 48,
  24, 36, 20, 50, 26, 38, 18, 28, 14, 22, 10, 16, 8, 6, 4,
];

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function renderFormattedText(text) {
  const parts = String(text ?? '').split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx} className="font-semibold text-[var(--ink-primary)]">{part.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export default function IBAgentPage() {
  const user = getCurrentUser();
  const isPrivileged = user?.role === 'admin' || user?.role === 'staff';

  const [sessionId, setSessionId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [wantAudio, setWantAudio] = useState(false);
  const [mode, setMode] = useState('local-tools');
  const [voiceActive, setVoiceActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [providers, setProviders] = useState({ stt: null, llm: null, tts: null });

  const endRef = useRef(null);
  const wsRef = useRef(null);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const wantAudioRef = useRef(wantAudio);

  useEffect(() => {
    wantAudioRef.current = wantAudio;
  }, [wantAudio]);

  useEffect(() => {
    const hydrateLatest = async () => {
      try {
        const res = await getAgentSessions();
        if (res.success && Array.isArray(res.data) && res.data.length > 0) {
          const latest = res.data[0];
          setSessionId(latest.id);
          const msgRes = await getAgentMessages(latest.id);
          if (msgRes.success && Array.isArray(msgRes.data)) {
            setMessages(msgRes.data);
          }
        }
      } catch {
        notify.error('Could not load previous IB Agent session.');
      }
    };
    hydrateLatest();
    return () => {
      stopVoiceSession(true);
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const playWavBase64 = (b64) => {
    if (!b64) return;
    try {
      const audio = new Audio(`data:audio/wav;base64,${b64}`);
      setSpeaking(true);
      audio.onended = () => setSpeaking(false);
      audio.onerror = () => setSpeaking(false);
      audio.play().catch(() => setSpeaking(false));
    } catch {
      setSpeaking(false);
    }
  };

  const stopVoiceSession = (silent = false) => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore stop errors on teardown
      }
    }
    recorderRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore close errors on teardown
      }
      wsRef.current = null;
    }

    setVoiceActive(false);
    setMuted(false);
    setSpeaking(false);
    if (!silent) {
      notify.info('Voice session ended.');
    }
  };

  const connectWebSocket = () => {
    return new Promise((resolve, reject) => {
      const token = getAuthToken();
      if (!token) {
        reject(new Error('Missing auth token'));
        return;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/agent`;
      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        wsRef.current = ws;
        ws.send(JSON.stringify({ type: 'auth', token }));
        resolve(ws);
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'error') {
            notify.error(data.message || 'Voice agent error.');
            setSending(false);
            return;
          }
          if (data.type === 'turn') {
            setSending(false);
            setSessionId(data.session_id);
            if (data.providers?.llm) setMode(data.providers.llm);
            if (data.providers) setProviders(data.providers);

            if (data.fallback_used?.stt) {
              notify.warning(`STT failed over to ${data.providers?.stt || 'fallback'}.`);
            }
            if (data.fallback_used?.tts) {
              notify.warning(`TTS failed over to ${data.providers?.tts || 'fallback'}.`);
            }

            const now = Date.now();
            const toolEntries = (data.tool_calls || []).map((tc, idx) => ({
              id: `tool-ws-${now}-${idx}`,
              role: 'tool',
              tool_name: tc.tool_name,
              content: tc.summary,
            }));

            setMessages((prev) => [
              ...prev,
              { id: `user-ws-${now}`, role: 'user', content: data.transcript },
              ...toolEntries,
              { id: `assistant-ws-${now}`, role: 'assistant', content: data.reply },
            ]);

            if (data.audio_base64 && wantAudioRef.current) {
              playWavBase64(data.audio_base64);
            }
          }
        } catch {
          setSending(false);
          notify.error('Received malformed voice response.');
        }
      };

      ws.onclose = (ev) => {
        if (wsRef.current === ws) {
          wsRef.current = null;
          setVoiceActive(false);
          setMuted(false);
          setSending(false);
          if (ev.code === 1008) {
            notify.error('Voice session unauthorized. Please sign in again.');
          } else if (ev.code !== 1000 && ev.code !== 1005) {
            notify.warning('Voice connection disconnected.');
          }
        }
      };

      ws.onerror = () => {
        reject(new Error('Could not connect to /ws/agent'));
      };
    });
  };

  const handleStartVoice = async () => {
    if (voiceActive) {
      stopVoiceSession(false);
      return;
    }

    try {
      await connectWebSocket();
    } catch {
      notify.error('Could not connect to voice server (/ws/agent).');
      return;
    }

    setVoiceActive(true);
    if (!navigator.mediaDevices?.getUserMedia) {
      notify.warning('Microphone unavailable — connected in WebSocket text mode.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/wav';
      const recorder = new MediaRecorder(stream, { mimeType });
      recorderRef.current = recorder;

      recorder.ondataavailable = async (ev) => {
        if (!ev.data || ev.data.size === 0 || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          return;
        }
        try {
          setSending(true);
          const buf = await ev.data.arrayBuffer();
          wsRef.current.send(
            JSON.stringify({
              type: 'audio',
              audio_base64: arrayBufferToBase64(buf),
              mime_type: mimeType,
              want_audio: wantAudioRef.current,
            })
          );
        } catch {
          setSending(false);
          notify.error('Could not send recorded audio.');
        }
      };

      recorder.start(4000);
      notify.success('Voice session live.');
    } catch {
      notify.warning('Microphone access denied — you can still type over the live WebSocket.');
    }
  };

  const handleToggleMute = () => {
    if (!streamRef.current) {
      setMuted((m) => !m);
      return;
    }
    const nextMuted = !muted;
    streamRef.current.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setMuted(nextMuted);
    if (recorderRef.current) {
      if (nextMuted && recorderRef.current.state === 'recording') {
        recorderRef.current.pause();
      } else if (!nextMuted && recorderRef.current.state === 'paused') {
        recorderRef.current.resume();
      }
    }
    notify.info(nextMuted ? 'Microphone muted.' : 'Microphone unmuted.');
  };

  const handleSend = async (rawText) => {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;

    setInput('');
    setSending(true);

    // If a live WebSocket is open, route text directly over WS (honoring want_audio toggle)
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'text',
          text,
          want_audio: wantAudioRef.current,
        })
      );
      return;
    }

    const optimisticId = `temp-${Date.now()}`;
    setMessages((prev) => [...prev, { id: optimisticId, role: 'user', content: text }]);

    try {
      const res = await sendAgentMessage(text, sessionId);
      setSending(false);

      if (!res.success || !res.data) {
        notify.error(res.error || 'Could not reach IB Agent. Please try again.');
        setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
        return;
      }

      setSessionId(res.data.session_id);
      setMode(res.data.mode || 'local-tools');

      const toolEntries = (res.data.tool_calls || []).map((tc, idx) => ({
        id: `tool-${Date.now()}-${idx}`,
        role: 'tool',
        tool_name: tc.tool_name,
        content: tc.summary,
      }));

      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticId),
        res.data.user_message,
        ...toolEntries,
        res.data.assistant_message,
      ]);
    } catch {
      setSending(false);
      notify.error('Network error while talking to IB Agent.');
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
    }
  };

  const handleNewSession = () => {
    setSessionId(null);
    setMessages([]);
    notify.info('Started a new IB Agent session.');
  };

  const waveActive = sending || speaking || (voiceActive && !muted);

  return (
    <div className="max-w-[740px] mx-auto px-4 sm:px-6 py-4 sm:py-6 flex flex-col gap-3">
      {/* Compact top header matching i.html voice-header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.11em] text-[var(--ink-muted)]">
            {mode === 'gemini' ? 'Gemini Flash · Live Tools' : 'Local Verified Tools'}
            {voiceActive && providers.stt ? ` · STT: ${providers.stt}` : ''}
            {voiceActive && providers.tts ? ` · TTS: ${providers.tts}` : ''}
          </span>
        </div>
        <div className="flex items-center gap-3">
          {isPrivileged && (
            <Link
              to="/audit"
              className="text-[13px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] underline underline-offset-4"
            >
              Audit Flags &amp; DB ↗
            </Link>
          )}
          <button onClick={handleNewSession} className="btn-theme-secondary h-8 px-3 text-xs">
            <RotateCcw className="w-3.5 h-3.5" />
            <span>New</span>
          </button>
        </div>
      </div>

      {/* Main Card matching i.html voice-card */}
      <section className={`card-theme px-5 sm:px-9 py-6 sm:py-7 flex flex-col items-center ${waveActive ? 'is-listening' : ''}`}>
        <p className="text-[10.5px] font-semibold uppercase tracking-[0.11em] text-[var(--ink-muted)] mb-1.5">
          IB Sales Agent
        </p>
        <h1 className="font-display text-3xl sm:text-[38px] font-semibold tracking-tight leading-tight text-[var(--ink-primary)] mb-4 text-center">
          How can I help?
        </h1>

        {/* 29-bar terracotta waveform */}
        <div className="flex items-center justify-center gap-[3.5px] h-12 mb-4" aria-hidden="true">
          {WAVE_HEIGHTS.map((h, i) => (
            <span
              key={i}
              className="waveform-bar w-[3.5px]"
              style={{
                height: `${Math.round(h * 0.85)}px`,
                backgroundColor: 'var(--accent-mid)',
                borderRadius: 'var(--radius-pill)',
                animationDelay: `${(i % 7) * 95}ms`,
              }}
            />
          ))}
        </div>

        {/* Controls row */}
        <div className="flex flex-wrap items-center justify-center gap-2.5 mb-2">
          {!voiceActive ? (
            <button onClick={handleStartVoice} className="btn-theme-primary h-9 px-5">
              <Mic className="w-3.5 h-3.5" />
              <span>Start voice session</span>
            </button>
          ) : (
            <>
              <button onClick={handleToggleMute} className="btn-theme-secondary h-9 px-4">
                {muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                <span>{muted ? 'Unmute' : 'Mute'}</span>
              </button>
              <button onClick={() => stopVoiceSession(false)} className="btn-theme-primary h-9 px-4">
                <PhoneOff className="w-3.5 h-3.5" />
                <span>End session</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              const next = !wantAudio;
              setWantAudio(next);
              notify.info(next ? 'Audio output enabled (uses TTS credits).' : 'Text-only mode enabled (0 TTS credits used).');
            }}
            className="btn-theme-secondary h-9 px-4"
          >
            {wantAudio ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>{wantAudio ? 'Audio on' : 'Text only'}</span>
          </button>
        </div>

        <p className="text-[11px] font-semibold text-[var(--ink-secondary)] mb-3 text-center">
          Transcripts are saved on this server. Avoid sharing sensitive information.
        </p>

        {/* Empty prompt or transcript box */}
        {messages.length === 0 ? (
          <div
            className="w-full px-5 py-5 text-center text-[13px] text-[var(--ink-secondary)] mb-3.5"
            style={{
              backgroundColor: 'var(--surface-empty)',
              borderRadius: 'var(--radius-inner)',
            }}
          >
            Ask about plans, pricing, quotes, invoices, or promo codes — or pick a prompt below.
          </div>
        ) : (
          <div
            role="log"
            aria-live="polite"
            className="w-full max-h-[240px] overflow-y-auto px-3 py-2.5 mb-3.5 flex flex-col gap-2.5"
            style={{
              backgroundColor: 'var(--surface-muted)',
              border: 'var(--border-width) solid var(--border-subtle)',
              borderRadius: 'var(--radius-inner)',
            }}
          >
            {messages.map((msg) => {
              if (msg.role === 'tool') {
                return (
                  <div
                    key={msg.id}
                    className="self-start inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'var(--surface-card)',
                      border: '1px solid var(--border-control)',
                      borderRadius: 'var(--radius-bubble)',
                      color: 'var(--accent-primary)',
                    }}
                  >
                    <Wrench className="w-3 h-3" />
                    <span className="uppercase">{msg.tool_name}:</span>
                    <span className="font-mono text-[var(--ink-secondary)]">{msg.content}</span>
                  </div>
                );
              }
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  style={{
                    backgroundColor: isUser ? 'var(--surface-sage-tint)' : 'transparent',
                    borderRadius: 'var(--radius-bubble)',
                  }}
                  className={isUser ? 'px-3.5 py-2.5' : 'px-3.5 py-1.5'}
                >
                  <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-[var(--ink-secondary)] mb-1">
                    {isUser ? 'You' : 'IB Sales Agent'}
                  </div>
                  <p className="text-[13.5px] leading-relaxed text-[var(--ink-primary)] whitespace-pre-wrap break-words m-0">
                    {renderFormattedText(msg.content)}
                  </p>
                </div>
              );
            })}
            {sending && (
              <div className="px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-primary)]">
                IB Sales Agent is checking database tools...
              </div>
            )}
            <div ref={endRef} />
          </div>
        )}

        {/* Quick-prompt chips */}
        <div className="flex flex-wrap justify-center gap-2 mb-3 w-full">
          {QUICK_PROMPTS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => handleSend(chip)}
              disabled={sending}
              className="chip-theme max-w-full whitespace-normal text-center break-words"
            >
              {chip}
            </button>
          ))}
        </div>

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="w-full min-w-0 flex items-center gap-2.5"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type a message..."
            aria-label="Type a message"
            className="input-theme flex-1 min-w-0"
            disabled={sending}
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="h-11 px-5 btn-theme-primary shrink-0"
            style={{
              backgroundColor: input.trim() && !sending ? 'var(--brand-primary)' : 'var(--brand-disabled)',
              borderColor: input.trim() && !sending ? 'var(--brand-primary)' : 'var(--brand-disabled)',
              color: '#ffffff',
            }}
          >
            <span>Send</span>
            <ArrowUp className="w-4 h-4" />
          </button>
        </form>
      </section>
    </div>
  );
}
