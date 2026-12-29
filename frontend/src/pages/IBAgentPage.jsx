import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mic, MicOff, PhoneOff, Volume2, VolumeX, RotateCcw, Wrench, ArrowUp, ArrowDown } from 'lucide-react';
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
  const [viewMode, setViewMode] = useState('text'); // 'text' | 'voice'
  const [wantAudio, setWantAudio] = useState(false);
  const [mode, setMode] = useState('local-tools');
  const [voiceActive, setVoiceActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [providers, setProviders] = useState({ stt: null, llm: null, tts: null });
  const [showScrollDown, setShowScrollDown] = useState(false);

  const endRef = useRef(null);
  const scrollContainerRef = useRef(null);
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
    notify.info('Started a new chat.');
  };

  useEffect(() => {
    const onNewChat = () => handleNewSession();
    const onViewMode = (e) => {
      const next = e.detail === 'voice' ? 'voice' : 'text';
      setViewMode(next);
      setWantAudio(next === 'voice');
      if (next === 'text' && voiceActive) {
        stopVoiceSession(true);
      }
    };
    window.addEventListener('ib:new-chat', onNewChat);
    window.addEventListener('ib:agent-view-mode', onViewMode);
    return () => {
      window.removeEventListener('ib:new-chat', onNewChat);
      window.removeEventListener('ib:agent-view-mode', onViewMode);
    };
  }, [voiceActive]);

  const waveActive = sending || speaking || (voiceActive && !muted);

  const transcriptBox =
    messages.length === 0 ? (
      <div className="w-full flex-1 flex items-center justify-center px-5 py-8 text-center text-[13.5px] text-[var(--ink-muted)]">
        {viewMode === 'voice'
          ? 'Start a voice session and speak — your live transcript will appear here.'
          : 'Ask about plans, pricing, quotes, invoices, or promo codes — or pick a prompt below.'}
      </div>
    ) : (
      <div
        role="log"
        aria-live="polite"
        className="w-full py-3"
      >
        <div className="max-w-[820px] mx-auto px-4 sm:px-6 flex flex-col gap-3">
        {messages.map((msg) => {
          if (msg.role === 'tool') {
            return (
              <div
                key={msg.id}
                className="self-start inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--surface-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-pill)',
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
                backgroundColor: isUser ? 'var(--surface-sage-tint)' : 'var(--surface-card)',
                border: isUser ? 'none' : '1px solid var(--border-subtle)',
              }}
              className={`max-w-[82%] sm:max-w-[74%] px-4 py-2.5 shadow-theme-control ${
                isUser
                  ? 'self-end rounded-2xl rounded-tr-sm'
                  : 'self-start rounded-2xl rounded-tl-sm'
              }`}
            >
              <div
                className={`text-[10px] font-bold uppercase tracking-[0.06em] mb-1 ${
                  isUser ? 'text-right text-[var(--ink-secondary)]' : 'text-left text-[var(--accent-primary)]'
                }`}
              >
                {isUser ? 'You' : 'IB Sales Agent'}
              </div>
              <p className="text-[13.5px] leading-relaxed text-[var(--ink-primary)] whitespace-pre-wrap break-words m-0">
                {renderFormattedText(msg.content)}
              </p>
            </div>
          );
        })}
        {sending && (
          <div className="self-start px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-primary)]">
            IB Sales Agent is checking database tools...
          </div>
        )}
        <div ref={endRef} />
        </div>
      </div>
    );

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollDown(distanceFromBottom > 120);
  };

  const latestUserMessage = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  const chatTitle = latestUserMessage
    ? latestUserMessage.trim().length > 52
      ? `${latestUserMessage.trim().slice(0, 52)}...`
      : latestUserMessage.trim()
    : 'How can I help?';

  const scrollToBottom = () => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="w-full h-screen flex flex-col overflow-hidden relative">
      {viewMode === 'voice' ? (
        /* VOICE VIEW: Floating top header/waveform + edge-to-edge full-height scrollbar */
        <section className={`flex-1 min-h-0 w-full flex flex-col relative ${waveActive ? 'is-listening' : ''}`}>
          <div
            className="fixed top-0 left-0 right-2 pt-3.5 pb-6 flex flex-col items-center gap-3 px-4 text-center z-10 pointer-events-none"
            style={{ background: 'linear-gradient(to bottom, var(--bg-canvas) 82%, transparent)' }}
          >
            <div className="max-w-[520px] mx-auto">
              <p className="text-[10px] font-semibold uppercase tracking-[0.11em] text-[var(--ink-muted)] mb-0.5">
                IB Sales Agent · Voice
              </p>
              <h1
                title={latestUserMessage || 'How can I help?'}
                className="font-display text-lg sm:text-[21px] font-semibold tracking-tight leading-snug text-[var(--ink-primary)] truncate"
              >
                {chatTitle}
              </h1>
            </div>

            {!voiceActive ? (
              <button
                type="button"
                onClick={handleStartVoice}
                aria-label="Start voice session"
                className="pointer-events-auto group flex items-center gap-3 pl-2 pr-5 py-2 transition cursor-pointer"
                style={{
                  backgroundColor: 'var(--surface-card)',
                  border: '1px solid var(--border-control)',
                  borderRadius: 'var(--radius-pill)',
                  boxShadow: 'var(--shadow-card)',
                }}
              >
                <span
                  className="w-11 h-11 rounded-full flex items-center justify-center transition-transform duration-150 group-hover:scale-105"
                  style={{
                    backgroundColor: 'var(--brand-primary)',
                    color: '#ffffff',
                  }}
                >
                  <Mic className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-medium text-[var(--ink-muted)] text-center whitespace-nowrap">
                  Transcripts are saved on this server and synced with Text view.
                </span>
              </button>
            ) : (
              <div
                className="pointer-events-auto flex items-center justify-center gap-3 px-5 py-3"
                style={{
                  backgroundColor: 'var(--surface-card)',
                  border: '1px solid var(--accent-primary)',
                  borderRadius: 'var(--radius-pill)',
                  boxShadow: 'var(--shadow-card)',
                }}
              >
                <button
                  type="button"
                  onClick={handleToggleMute}
                  aria-label={muted ? 'Unmute' : 'Mute'}
                  title={muted ? 'Unmute' : 'Mute'}
                  className="btn-theme-secondary h-9 w-9 p-0 shrink-0"
                >
                  {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                <div className="flex items-center justify-center gap-[3px] h-10" aria-hidden="true">
                  {WAVE_HEIGHTS.map((h, i) => (
                    <span
                      key={i}
                      className="waveform-bar w-[3px]"
                      style={{
                        height: `${Math.round(h * 0.72)}px`,
                        backgroundColor: 'var(--accent-mid)',
                        borderRadius: 'var(--radius-pill)',
                        animationDelay: `${(i % 7) * 95}ms`,
                      }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => stopVoiceSession(false)}
                  aria-label="End session"
                  title="End session"
                  className="btn-theme-primary h-9 w-9 p-0 shrink-0"
                >
                  <PhoneOff className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
            className="w-full mt-16 h-[calc(100vh-4rem)] overflow-y-auto pt-24 pb-16"
          >
            {transcriptBox}
          </div>
          {showScrollDown && (
            <button
              type="button"
              onClick={scrollToBottom}
              aria-label="Scroll to bottom"
              title="Scroll to bottom"
              className="btn-theme-secondary h-9 w-9 p-0 shadow-theme-card fixed bottom-5 left-1/2 -translate-x-1/2 z-20"
            >
              <ArrowDown className="w-4 h-4" />
            </button>
          )}
        </section>
      ) : (
        /* TEXT VIEW: Full-height edge-to-edge scrollbar with floating top header & bottom composer */
        <section className="flex-1 min-h-0 w-full flex flex-col relative">
          <div
            className="fixed top-0 left-0 right-2 pt-3.5 pb-4 px-4 text-center pointer-events-none z-10"
            style={{ background: 'linear-gradient(to bottom, var(--bg-canvas) 78%, transparent)' }}
          >
            <div className="max-w-[520px] mx-auto">
              <p className="text-[10px] font-semibold uppercase tracking-[0.11em] text-[var(--ink-muted)] mb-0.5">
                IB Sales Agent · Text
              </p>
              <h1
                title={latestUserMessage || 'How can I help?'}
                className="font-display text-lg sm:text-[21px] font-semibold tracking-tight leading-snug text-[var(--ink-primary)] truncate"
              >
                {chatTitle}
              </h1>
            </div>
          </div>

          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
            className="w-full mt-16 h-[calc(100vh-4rem)] overflow-y-auto pt-4 pb-52"
          >
            {transcriptBox}
          </div>

          <div
            className="fixed bottom-0 left-0 right-2 pt-3 pb-4 space-y-2.5 pointer-events-none z-10"
            style={{ background: 'linear-gradient(to top, var(--bg-canvas) 78%, transparent)' }}
          >
            <div className="pointer-events-auto relative space-y-2.5">
            {showScrollDown && (
              <button
                type="button"
                onClick={scrollToBottom}
                aria-label="Scroll to bottom"
                title="Scroll to bottom"
                className="btn-theme-secondary h-9 w-9 p-0 shadow-theme-card absolute -top-12 left-1/2 -translate-x-1/2 z-20"
              >
                <ArrowDown className="w-4 h-4" />
              </button>
            )}
            {/* Quick-prompt chips */}
            <div className="max-w-[820px] mx-auto px-4 sm:px-6 flex flex-wrap justify-center gap-2 w-full">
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
              className="max-w-[820px] mx-auto px-4 sm:px-6 w-full min-w-0 flex items-center gap-2.5"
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
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
