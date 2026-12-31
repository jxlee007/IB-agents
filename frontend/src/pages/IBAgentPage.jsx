import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mic, MicOff, PhoneOff, Volume2, VolumeX, RotateCcw, Wrench, ArrowUp, ArrowDown, History, X, ArrowLeft } from 'lucide-react';
import {
  getAuthToken,
  restoreSession,
  getCurrentUser,
  getAgentSessions,
  getAgentMessages,
  sendAgentMessage,
} from '../services/api';
import { createPcmPlayer, startPcmCapture } from '../utils/pcmAudio';
import notify from '../services/notify';

const QUICK_PROMPTS = [
  { label: 'List plans', prompt: 'List plans' },
  { label: 'Quote SAVE20', prompt: 'Quote IB Billing Core yearly US discount SAVE20' },
  { label: 'My subscriptions', prompt: 'My subscriptions' },
  { label: 'My invoices', prompt: 'My invoices' },
  { label: 'Check discount SAVE20', prompt: 'Check discount SAVE20' },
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
      const inner = part.slice(2, -2);
      const lower = inner.trim().toLowerCase();
      if (lower === 'my subscriptions' || lower === 'subscriptions') {
        return (
          <Link
            key={idx}
            to="/subscriptions"
            className="font-semibold underline underline-offset-2 hover:opacity-80 transition"
            style={{ color: 'var(--accent-primary)' }}
          >
            {inner} →
          </Link>
        );
      }
      if (lower === 'my invoices' || lower === 'invoices') {
        return (
          <Link
            key={idx}
            to="/invoices"
            className="font-semibold underline underline-offset-2 hover:opacity-80 transition"
            style={{ color: 'var(--accent-primary)' }}
          >
            {inner} →
          </Link>
        );
      }
      return <strong key={idx} className="font-semibold text-[var(--ink-primary)]">{inner}</strong>;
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
  const [transcribing, setTranscribing] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [sending, setSending] = useState(false);
  const [viewMode, setViewMode] = useState('text'); // 'text' | 'voice'
  const [wantAudio, setWantAudio] = useState(false);
  const [mode, setMode] = useState('local-tools');
  const [voiceActive, setVoiceActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [providers, setProviders] = useState({ stt: null, llm: null, tts: null });
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySessions, setHistorySessions] = useState([]);
  const [selectedHistorySession, setSelectedHistorySession] = useState(null);
  const [selectedHistoryMessages, setSelectedHistoryMessages] = useState([]);

  const openHistoryModal = async () => {
    setHistoryOpen(true);
    setSelectedHistorySession(null);
    setSelectedHistoryMessages([]);
    setHistoryLoading(true);
    try {
      const res = await getAgentSessions();
      if (res.success && Array.isArray(res.data)) {
        setHistorySessions(res.data);
      } else {
        notify.error(res.error || 'Could not load session history.');
      }
    } catch {
      notify.error('Could not load session history.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const viewHistorySession = async (session) => {
    setSelectedHistorySession(session);
    setSelectedHistoryMessages([]);
    setHistoryLoading(true);
    try {
      const res = await getAgentMessages(session.id);
      if (res.success && Array.isArray(res.data)) {
        setSelectedHistoryMessages(res.data);
      } else {
        notify.error(res.error || 'Could not load transcript.');
      }
    } catch {
      notify.error('Could not load transcript.');
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (!historyOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setHistoryOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [historyOpen]);

  const endRef = useRef(null);
  const scrollContainerRef = useRef(null);
  const wsRef = useRef(null);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const audioCtxRef = useRef(null);
  const pcmPlayerRef = useRef(null);
  const stopCaptureRef = useRef(null);
  const vadRafRef = useRef(null);
  const chunksRef = useRef([]);
  const speakingRef = useRef(false);
  const mutedRef = useRef(false);
  const transcribingRef = useRef(false);
  const sendingRef = useRef(false);
  const pendingTranscriptRef = useRef(null);
  const sessionIdRef = useRef(sessionId);
  const wantAudioRef = useRef(wantAudio);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    wantAudioRef.current = wantAudio;
  }, [wantAudio]);

  useEffect(() => {
    speakingRef.current = speaking;
  }, [speaking]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    transcribingRef.current = transcribing;
  }, [transcribing]);

  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);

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
  }, [messages, transcribing, sending]);

  const playWavBase64 = async (b64) => {
    if (!b64) return;
    // Prefer unlocked AudioContext (avoids Brave/Chrome autoplay blocks after async WS turns)
    const ctx = audioCtxRef.current;
    if (ctx && ctx.state !== 'closed') {
      try {
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        const binary = atob(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        const audioBuffer = await ctx.decodeAudioData(bytes.buffer.slice(0));
        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(ctx.destination);
        setSpeaking(true);
        source.onended = () => setSpeaking(false);
        source.start(0);
        return;
      } catch {
        // fall through to HTML Audio fallback
      }
    }

    try {
      const audio = new Audio(`data:audio/wav;base64,${b64}`);
      setSpeaking(true);
      audio.onended = () => setSpeaking(false);
      audio.onerror = () => {
        setSpeaking(false);
        notify.warning('Audio reply could not be played.');
      };
      audio.play().catch(() => {
        setSpeaking(false);
        notify.warning('Browser blocked audio playback. Click the page and try again.');
      });
    } catch {
      setSpeaking(false);
    }
  };

  const stopVoiceSession = (silent = false) => {
    if (stopCaptureRef.current) {
      try {
        stopCaptureRef.current();
      } catch {
        // ignore stop capture errors
      }
      stopCaptureRef.current = null;
    }

    if (pcmPlayerRef.current) {
      try {
        pcmPlayerRef.current.stop();
      } catch {
        // ignore player stop errors
      }
      pcmPlayerRef.current = null;
    }

    if (vadRafRef.current) {
      cancelAnimationFrame(vadRafRef.current);
      vadRafRef.current = null;
    }

    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      } catch {
        // ignore stop errors on teardown
      }
    }
    recorderRef.current = null;
    chunksRef.current = [];

    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch {
        // ignore close errors on teardown
      }
      audioCtxRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    if (wsRef.current) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'stt_stop' }));
      } catch {
        // ignore send errors on teardown
      }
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
    setTranscribing(false);
    setInterimText('');
    setSending(false);
    pendingTranscriptRef.current = null;
  };

  const connectWebSocket = async () => {
    // Refresh access token silently before opening WS (avoids 15-min JWT expiry on open tabs)
    let token = getAuthToken();
    try {
      await restoreSession();
      token = getAuthToken();
    } catch {
      // fall back to current in-memory token if refresh endpoint fails
    }

    return new Promise((resolve, reject) => {
      if (!token) {
        reject(new Error('Missing auth token'));
        return;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = import.meta.env.VITE_WS_URL || `${proto}//${window.location.host}/ws/agent`;
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      let settled = false;

      ws.onopen = () => {
        wsRef.current = ws;
        ws.send(JSON.stringify({ type: 'auth', token }));
      };

      ws.onmessage = (event) => {
        // Binary frame = raw PCM16 @ 24kHz audio chunk from Cartesia WS streaming
        if (event.data instanceof ArrayBuffer) {
          if (pcmPlayerRef.current) {
            pcmPlayerRef.current.enqueue(event.data);
          }
          return;
        }
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'auth_ok') {
            if (!settled) {
              settled = true;
              resolve(ws);
            }
            return;
          }
          if (data.type === 'stt_ready') {
            return;
          }
          if (data.type === 'error') {
            if (!settled) {
              settled = true;
              reject(new Error(data.message || 'Voice authentication failed.'));
            }
            notify.error(data.message || 'Voice agent error.', { toastId: 'ws-auth-error' });
            setTranscribing(false);
            setInterimText('');
            setSending(false);
            return;
          }
          if (data.type === 'transcript_interim') {
            setTranscribing(true);
            setInterimText(data.text || '');
            return;
          }
          if (data.type === 'transcript') {
            const now = Date.now();
            const userEntryId = `user-ws-${now}`;
            pendingTranscriptRef.current = userEntryId;
            setTranscribing(false);
            setInterimText('');
            setSending(true);
            if (data.fallback_used) {
              notify.warning(`STT failed over to ${data.provider || 'fallback'}.`);
            }
            setMessages((prev) => [
              ...prev,
              { id: userEntryId, role: 'user', content: data.transcript },
            ]);
            return;
          }
          if (data.type === 'turn_meta' || data.type === 'turn') {
            setTranscribing(false);
            setInterimText('');
            setSending(false);
            setSessionId(data.session_id);
            window.dispatchEvent(new Event('ib:sessions-updated'));
            if (data.providers?.llm) setMode(data.providers.llm);
            if (data.providers) setProviders(data.providers);

            if (data.fallback_used?.stt && !pendingTranscriptRef.current) {
              notify.warning(`STT failed over to ${data.providers?.stt || 'fallback'}.`);
            }
            if (data.fallback_used?.tts) {
              notify.warning(`TTS failed over to ${data.providers?.tts || 'fallback'}.`);
            }

            const now = Date.now();
            const alreadyShown = Boolean(pendingTranscriptRef.current);
            pendingTranscriptRef.current = null;
            const toolEntries = (data.tool_calls || []).map((tc, idx) => ({
              id: `tool-ws-${now}-${idx}`,
              role: 'tool',
              tool_name: tc.tool_name,
              content: tc.summary,
            }));

            setMessages((prev) => [
              ...prev,
              ...(alreadyShown ? [] : [{ id: `user-ws-${now}`, role: 'user', content: data.transcript }]),
              ...toolEntries,
              { id: `assistant-ws-${now}`, role: 'assistant', content: data.reply },
            ]);

            if (data.audio_base64) {
              playWavBase64(data.audio_base64);
            }
            return;
          }
          if (data.type === 'tts_start') {
            setSpeaking(true);
            const ctx = audioCtxRef.current;
            if (ctx && ctx.state !== 'closed') {
              if (!pcmPlayerRef.current) {
                pcmPlayerRef.current = createPcmPlayer(ctx, data.sample_rate || 24000, () => {
                  setSpeaking(false);
                });
              } else {
                pcmPlayerRef.current.reset();
              }
            }
            return;
          }
          if (data.type === 'tts_done') {
            if (pcmPlayerRef.current) {
              pcmPlayerRef.current.markStreamDone();
            } else {
              setSpeaking(false);
            }
            return;
          }
          if (data.type === 'turn_audio') {
            if (data.fallback_used) {
              notify.warning(`TTS failed over to ${data.provider || 'fallback'}.`);
            }
            if (data.audio_base64) {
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
          setTranscribing(false);
          setSending(false);
          if (ev.code === 1008) {
            if (!settled) {
              settled = true;
              reject(new Error('Voice session unauthorized.'));
            }
            notify.error('Voice session unauthorized. Please sign in again.', { toastId: 'ws-auth-error' });
          } else if (ev.code !== 1000 && ev.code !== 1005) {
            notify.warning('Voice connection disconnected.');
          }
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error('Could not connect to /ws/agent'));
        }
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
    } catch (err) {
      if (!/unauthorized|auth/i.test(err?.message || '')) {
        notify.error(err?.message || 'Could not connect to voice server (/ws/agent).');
      }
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
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const audioCtx = new AudioCtx();
      audioCtxRef.current = audioCtx;
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      pcmPlayerRef.current = createPcmPlayer(audioCtx, 24000, () => {
        setSpeaking(false);
      });

      // Notify backend to open Deepgram streaming WS (falls back to REST automatically if unavailable)
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'stt_start',
            session_id: sessionIdRef.current,
            want_audio: true,
          })
        );
      }

      // Stream compact raw PCM16 @ 16kHz binary frames continuously (paused during playback/turn)
      stopCaptureRef.current = startPcmCapture(
        audioCtx,
        stream,
        (pcmBuffer) => {
          if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(pcmBuffer);
          }
        },
        () =>
          Boolean(
            streamRef.current &&
              wsRef.current &&
              wsRef.current.readyState === WebSocket.OPEN &&
              !mutedRef.current &&
              !speakingRef.current &&
              !sendingRef.current
          )
      );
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
          session_id: sessionIdRef.current,
          text,
          want_audio: false,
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
      window.dispatchEvent(new Event('ib:sessions-updated'));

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

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('ib:active-session', { detail: sessionId }));
  }, [sessionId]);

  const handleNewSession = () => {
    sessionIdRef.current = null;
    setSessionId(null);
    setMessages([]);
    setTranscribing(false);
    setSending(false);
    pendingTranscriptRef.current = null;
  };

  useEffect(() => {
    const onNewChat = () => handleNewSession();
    const onSelectSession = async (e) => {
      const nextId = e.detail;
      if (!nextId) return;
      try {
        setSending(false);
        pendingTranscriptRef.current = null;
        setSessionId(nextId);
        const msgRes = await getAgentMessages(nextId);
        if (msgRes.success && Array.isArray(msgRes.data)) {
          setMessages(msgRes.data);
        } else {
          notify.error(msgRes.error || 'Could not load that session.');
        }
      } catch {
        notify.error('Could not load that session.');
      }
    };
    const onViewMode = (e) => {
      const next = e.detail === 'voice' ? 'voice' : 'text';
      setViewMode(next);
      setWantAudio(next === 'voice');
      if (next === 'text' && voiceActive) {
        stopVoiceSession(true);
      }
    };
    window.addEventListener('ib:new-chat', onNewChat);
    window.addEventListener('ib:select-session', onSelectSession);
    window.addEventListener('ib:agent-view-mode', onViewMode);
    return () => {
      window.removeEventListener('ib:new-chat', onNewChat);
      window.removeEventListener('ib:select-session', onSelectSession);
      window.removeEventListener('ib:agent-view-mode', onViewMode);
    };
  }, [voiceActive]);

  const waveActive = transcribing || sending || speaking || (voiceActive && !muted);

  const transcriptBox =
    messages.length === 0 && !transcribing ? (
      <div className="w-full h-full flex items-center justify-center px-6 py-10 text-center text-[13.5px] text-[var(--ink-muted)]">
        Speak using the voice panel on the left, or type a message below to start.
      </div>
    ) : (
      <div
        role="log"
        aria-live="polite"
        className="w-full px-4 sm:px-5 py-4 flex flex-col gap-3"
      >
        {messages.map((msg) => {
          if (msg.role === 'tool') {
            return (
              <div
                key={msg.id}
                className="self-start inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--surface-muted)',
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
                backgroundColor: isUser ? 'var(--surface-sage-tint)' : 'var(--surface-muted)',
                border: isUser ? 'none' : '1px solid var(--border-subtle)',
              }}
              className={`max-w-[84%] sm:max-w-[78%] px-4 py-2.5 shadow-theme-control ${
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
        {(transcribing || interimText) && (
          <div
            role="status"
            aria-label="Transcribing your speech"
            className="self-end max-w-[84%] sm:max-w-[78%] px-4 py-2.5 rounded-2xl rounded-tr-sm shadow-theme-control"
            style={{ backgroundColor: 'var(--surface-sage-tint)' }}
          >
            {interimText ? (
              <>
                <div className="text-[10px] font-bold uppercase tracking-[0.06em] mb-1 text-right text-[var(--ink-secondary)]">
                  You · listening
                </div>
                <p className="text-[13.5px] leading-relaxed text-[var(--ink-secondary)] italic whitespace-pre-wrap break-words m-0">
                  {interimText}
                </p>
              </>
            ) : (
              <div className="inline-flex items-center gap-1.5 py-0.5">
                <span className="w-2 h-2 rounded-full animate-bounce" style={{ backgroundColor: 'var(--ink-secondary)', animationDelay: '0ms' }} />
                <span className="w-2 h-2 rounded-full animate-bounce" style={{ backgroundColor: 'var(--ink-secondary)', animationDelay: '150ms' }} />
                <span className="w-2 h-2 rounded-full animate-bounce" style={{ backgroundColor: 'var(--ink-secondary)', animationDelay: '300ms' }} />
              </div>
            )}
          </div>
        )}
        {sending && (
          <div
            role="status"
            aria-label="IB Sales Agent is replying"
            className="self-start px-4 py-3 rounded-2xl rounded-tl-sm shadow-theme-control inline-flex items-center gap-1.5"
            style={{ backgroundColor: 'var(--surface-muted)', border: '1px solid var(--border-subtle)' }}
          >
            <span className="w-2 h-2 rounded-full animate-bounce" style={{ backgroundColor: 'var(--accent-primary)', animationDelay: '0ms' }} />
            <span className="w-2 h-2 rounded-full animate-bounce" style={{ backgroundColor: 'var(--accent-primary)', animationDelay: '150ms' }} />
            <span className="w-2 h-2 rounded-full animate-bounce" style={{ backgroundColor: 'var(--accent-primary)', animationDelay: '300ms' }} />
          </div>
        )}
        <div ref={endRef} />
      </div>
    );

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollDown(distanceFromBottom > 120);
  };

  const scrollToBottom = () => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-6 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:h-[calc(100vh-4rem)] lg:overflow-hidden">
      {/* LEFT PANEL: Voice Waveform Console */}
      <section
        className={`lg:col-span-4 card-theme p-6 flex flex-col items-center justify-between gap-6 ${
          waveActive ? 'is-listening' : ''
        }`}
      >
        <div className="w-full text-center space-y-1">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.11em] text-[var(--ink-muted)]">
            IB Sales Agent
          </p>
          <h1 className="font-display text-2xl sm:text-[26px] font-semibold tracking-tight text-[var(--ink-primary)]">
            Voice Console
          </h1>
          <p className="text-xs text-[var(--ink-secondary)]">
            {sessionId ? `Active Session #${sessionId}` : 'Ready for a new session'}
          </p>
        </div>

        {/* Live Waveform */}
        <div className="flex flex-col items-center justify-center gap-6 my-auto w-full">
          <div className="flex items-center justify-center gap-[3.5px] h-16" aria-hidden="true">
            {WAVE_HEIGHTS.map((h, i) => (
              <span
                key={i}
                className="waveform-bar w-[3.5px]"
                style={{
                  height: `${h}px`,
                  backgroundColor: voiceActive ? 'var(--accent-primary)' : 'var(--accent-mid)',
                  borderRadius: 'var(--radius-pill)',
                  animationDelay: `${(i % 7) * 95}ms`,
                }}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={voiceActive ? () => stopVoiceSession(false) : handleStartVoice}
            aria-label={voiceActive ? 'Stop audio' : 'Start audio'}
            className="w-full max-w-xs group flex items-center gap-3 pl-2 pr-5 py-2 transition cursor-pointer"
            style={{
              backgroundColor: 'var(--surface-muted)',
              border: voiceActive ? '1px solid var(--accent-primary)' : '1px solid var(--border-control)',
              borderRadius: 'var(--radius-pill)',
              boxShadow: 'var(--shadow-control)',
            }}
          >
            <span
              className="w-11 h-11 rounded-full flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105"
              style={{
                backgroundColor: 'var(--accent-primary)',
                color: '#ffffff',
              }}
            >
              <Mic className="w-5 h-5" />
            </span>
            <span className="text-xs font-semibold text-[var(--ink-primary)] whitespace-nowrap">
              {voiceActive
                ? speaking
                  ? 'Speaking... tap to stop'
                  : transcribing
                    ? 'Transcribing...'
                    : sending
                      ? 'Replying...'
                      : 'Listening — pause to send'
                : 'Start voice session'}
            </span>
          </button>

          <p className="text-[11px] text-[var(--ink-muted)] text-center max-w-xs">
            Transcripts are saved on this server and shown live on the right.
          </p>
        </div>

        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={handleNewSession}
            className="btn-theme-secondary h-9 px-4 gap-1.5 text-xs"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>New session</span>
          </button>
          <button
            type="button"
            onClick={openHistoryModal}
            className="btn-theme-secondary h-9 px-4 gap-1.5 text-xs"
          >
            <History className="w-3.5 h-3.5" />
            <span>History</span>
          </button>
        </div>
      </section>

      {/* RIGHT PANEL: Continuous Text Transcript Chat Window */}
      <section className="lg:col-span-8 card-theme flex flex-col min-h-[520px] lg:min-h-0 overflow-hidden relative">
        <div
          className="shrink-0 px-5 py-3 flex items-center justify-between gap-3"
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          <span className="text-xs font-semibold text-[var(--ink-primary)]">
            Live Transcript
          </span>
          {sessionId && (
            <span
              className="px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ink-muted)]"
              style={{
                backgroundColor: 'var(--surface-muted)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-pill)',
              }}
            >
              Session #{sessionId}
            </span>
          )}
        </div>

        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="flex-1 min-h-0 overflow-y-auto"
        >
          {transcriptBox}
        </div>

        {showScrollDown && (
          <button
            type="button"
            onClick={scrollToBottom}
            aria-label="Scroll to bottom"
            title="Scroll to bottom"
            className="btn-theme-secondary h-9 w-9 p-0 shadow-theme-card absolute bottom-32 left-1/2 -translate-x-1/2 z-20"
          >
            <ArrowDown className="w-4 h-4" />
          </button>
        )}

        <div
          className="shrink-0 px-4 sm:px-5 pt-3 pb-4 space-y-2.5"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => handleSend(chip.prompt)}
                title={chip.prompt}
                disabled={sending}
                className="chip-theme max-w-full whitespace-nowrap"
              >
                {chip.label}
              </button>
            ))}
          </div>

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
        </div>
      </section>

      {/* Read-Only Session History Modal */}
      {historyOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Session history (read-only)"
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={() => setHistoryOpen(false)}
        >
          <div
            className="card-theme w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="shrink-0 px-5 py-4 flex items-center justify-between gap-3"
              style={{ borderBottom: '1px solid var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {selectedHistorySession && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedHistorySession(null);
                      setSelectedHistoryMessages([]);
                    }}
                    aria-label="Back to sessions"
                    className="btn-theme-secondary h-8 w-8 p-0 shrink-0"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                )}
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--ink-muted)]">
                    Read-only History
                  </p>
                  <h2 className="font-display text-lg font-semibold text-[var(--ink-primary)] truncate">
                    {selectedHistorySession
                      ? `Session #${selectedHistorySession.id} — ${selectedHistorySession.title || 'Transcript'}`
                      : 'Previous Sessions'}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label="Close history"
                className="btn-theme-secondary h-8 w-8 p-0 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-5">
              {historyLoading ? (
                <div className="py-10 text-center text-sm text-[var(--ink-muted)]">Loading...</div>
              ) : selectedHistorySession ? (
                selectedHistoryMessages.length === 0 ? (
                  <div className="py-10 text-center text-sm text-[var(--ink-muted)]">
                    No messages recorded in this session.
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {selectedHistoryMessages.map((msg) => {
                      if (msg.role === 'tool') {
                        return (
                          <div
                            key={msg.id}
                            className="self-start inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold"
                            style={{
                              backgroundColor: 'var(--surface-muted)',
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
                            backgroundColor: isUser ? 'var(--surface-sage-tint)' : 'var(--surface-muted)',
                            border: isUser ? 'none' : '1px solid var(--border-subtle)',
                          }}
                          className={`max-w-[84%] px-4 py-2.5 shadow-theme-control ${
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
                  </div>
                )
              ) : historySessions.length === 0 ? (
                <div className="py-10 text-center text-sm text-[var(--ink-muted)]">
                  No previous sessions yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {historySessions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => viewHistorySession(s)}
                      className="w-full text-left px-4 py-3 rounded-[var(--radius-inner)] transition flex items-center justify-between gap-3 cursor-pointer"
                      style={{
                        backgroundColor: 'var(--surface-muted)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--ink-primary)] truncate">
                          {s.title || `Session #${s.id}`}
                        </div>
                        <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                          Session #{s.id}
                          {s.updated_at ? ` · ${new Date(s.updated_at).toLocaleString()}` : ''}
                        </div>
                      </div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--accent-primary)] shrink-0">
                        View
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
