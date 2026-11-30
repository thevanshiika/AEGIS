import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Mic, MicOff, Radio, Square, Volume2, VolumeX } from 'lucide-react';
import type { AegisState } from '../types/aegis';
import { aegisApi } from '../api/aegisClient';

interface JarvisVoiceAgentProps {
  onStateSync: (nextState: AegisState) => void;
  onRefreshState: () => Promise<void>;
  onError: (msg: string) => void;
  latestAgentText?: string;
}

type VoiceStatus = 'idle' | 'connecting' | 'listening' | 'speaking' | 'recording_clip' | 'processing';

function downsampleBuffer(
  buffer: Float32Array,
  inputSampleRate: number,
  targetSampleRate = 16000
): Float32Array {
  if (inputSampleRate === targetSampleRate) {
    return buffer;
  }
  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function float32ToPcm16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const count = Math.floor(bytes.length / 2);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

export function JarvisVoiceAgent({
  onStateSync,
  onRefreshState,
  onError,
  latestAgentText,
}: JarvisVoiceAgentProps) {
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [muted, setMuted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [userCaption, setUserCaption] = useState('');
  const [agentCaption, setAgentCaption] = useState('');
  const [toolBanner, setToolBanner] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const mutedRef = useRef<boolean>(false);
  const statusRef = useRef<VoiceStatus>('idle');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const clipAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const stopPlaybackQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore stopped source
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  }, []);

  const stopLiveSession = useCallback(() => {
    stopPlaybackQueue();
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
    setAudioLevel(0);
    setToolBanner(null);
    setStatus('idle');
  }, [stopPlaybackQueue]);

  useEffect(() => {
    return () => {
      stopLiveSession();
      if (clipAudioRef.current) {
        clipAudioRef.current.pause();
      }
    };
  }, [stopLiveSession]);

  const playPcm24kChunk = useCallback(
    (base64Audio: string) => {
      if (mutedRef.current) return;
      if (!outputCtxRef.current) {
        outputCtxRef.current = new AudioContext({ sampleRate: 24000 });
      }
      const ctx = outputCtxRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      const float32 = base64Pcm16ToFloat32(base64Audio);
      if (float32.length === 0) return;

      const buffer = ctx.createBuffer(1, float32.length, 24000);
      buffer.getChannelData(0).set(float32);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      const now = ctx.currentTime;
      const startAt = Math.max(now + 0.02, nextStartTimeRef.current);
      source.start(startAt);
      nextStartTimeRef.current = startAt + buffer.duration;

      activeSourcesRef.current.add(source);
      setStatus('speaking');
      setAudioLevel(0.7);

      source.onended = () => {
        activeSourcesRef.current.delete(source);
        if (activeSourcesRef.current.size === 0 && wsRef.current?.readyState === WebSocket.OPEN) {
          setStatus('listening');
          setAudioLevel(0.15);
        }
      };
    },
    []
  );

  const startLiveSession = async () => {
    if (status !== 'idle') {
      stopLiveSession();
      return;
    }

    try {
      setStatus('connecting');
      setUserCaption('');
      setAgentCaption('');
      setToolBanner(null);

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/api/voice-live`);
      wsRef.current = ws;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = new AudioContext({ sampleRate: 24000 });

      ws.onopen = () => {
        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (event) => {
          if (ws.readyState !== WebSocket.OPEN) return;
          const raw = event.inputBuffer.getChannelData(0);

          // Compute RMS amplitude for smooth Voice Orb visual feedback
          let sumSq = 0;
          for (let i = 0; i < raw.length; i++) {
            sumSq += raw[i] * raw[i];
          }
          const rms = Math.min(1, Math.sqrt(sumSq / raw.length) * 4.5);
          if (statusRef.current === 'listening') {
            setAudioLevel(rms);
          }

          const resampled = downsampleBuffer(raw, inputCtx.sampleRate, 16000);
          const base64 = float32ToPcm16Base64(resampled);
          ws.send(JSON.stringify({ audio: base64 }));
        };

        source.connect(processor);
        processor.connect(inputCtx.destination);
      };

      ws.onmessage = async (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            ready?: boolean;
            audio?: string;
            inputTranscript?: string;
            outputTranscript?: string;
            interrupted?: boolean;
            turnComplete?: boolean;
            toolEvent?: string;
            stateUpdated?: boolean;
            error?: string;
            sessionClosed?: boolean;
          };

          if (msg.ready) {
            setStatus('listening');
            setAgentCaption('AEGIS Live Voice online. Go ahead, I am listening.');
          }
          if (msg.inputTranscript) {
            setUserCaption((prev) => `${prev} ${msg.inputTranscript}`.trim().slice(-240));
          }
          if (msg.outputTranscript) {
            setAgentCaption((prev) => `${prev} ${msg.outputTranscript}`.trim().slice(-320));
          }
          if (msg.audio) {
            playPcm24kChunk(msg.audio);
          }
          if (msg.interrupted) {
            stopPlaybackQueue();
            setStatus('listening');
          }
          if (msg.turnComplete) {
            setToolBanner(null);
          }
          if (msg.toolEvent) {
            setToolBanner(msg.toolEvent);
          }
          if (msg.stateUpdated) {
            await onRefreshState();
          }
          if (msg.error) {
            onError(msg.error);
            stopLiveSession();
          }
          if (msg.sessionClosed) {
            stopLiveSession();
          }
        } catch {
          // Ignore non-JSON frames
        }
      };

      ws.onerror = () => {
        onError('Live voice WebSocket connection failed. You can use Push-to-Talk right below.');
        stopLiveSession();
      };

      ws.onclose = () => {
        if (statusRef.current !== 'idle') {
          stopLiveSession();
        }
      };
    } catch (err) {
      onError(
        err instanceof Error
          ? `Microphone error: ${err.message}`
          : 'Could not access microphone for voice mode.'
      );
      stopLiveSession();
    }
  };

  const togglePushToTalk = async () => {
    if (status === 'recording_clip' && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      return;
    }
    if (status !== 'idle') return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      recordedChunksRef.current = [];

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        for (const t of stream.getTracks()) t.stop();
        streamRef.current = null;
        setStatus('processing');
        setAudioLevel(0.35);

        try {
          const blob = new Blob(recordedChunksRef.current, { type: mimeType });
          const buffer = await blob.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          let binary = '';
          for (let i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          const base64 = btoa(binary);

          const res = await aegisApi.voiceTurn(base64, 'audio/webm');
          setUserCaption(res.transcript);
          setAgentCaption(res.reply);
          onStateSync(res.state);

          if (res.audioWavBase64 && !mutedRef.current) {
            if (clipAudioRef.current) {
              clipAudioRef.current.pause();
            }
            const audio = new Audio(`data:audio/wav;base64,${res.audioWavBase64}`);
            clipAudioRef.current = audio;
            setStatus('speaking');
            setAudioLevel(0.75);
            audio.onended = () => {
              setStatus('idle');
              setAudioLevel(0);
            };
            await audio.play();
          } else {
            setStatus('idle');
            setAudioLevel(0);
          }
        } catch (err) {
          onError(err instanceof Error ? err.message : 'Voice turn failed.');
          setStatus('idle');
          setAudioLevel(0);
        }
      };

      recorder.start();
      setStatus('recording_clip');
      setAudioLevel(0.5);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Microphone access denied.');
      setStatus('idle');
    }
  };

  const speakLatestResponse = async () => {
    if (!latestAgentText || status !== 'idle') return;
    try {
      setStatus('processing');
      const { audioWavBase64 } = await aegisApi.voiceSpeak(latestAgentText);
      if (audioWavBase64 && !muted) {
        const audio = new Audio(`data:audio/wav;base64,${audioWavBase64}`);
        clipAudioRef.current = audio;
        setStatus('speaking');
        setAudioLevel(0.7);
        audio.onended = () => {
          setStatus('idle');
          setAudioLevel(0);
        };
        await audio.play();
      } else {
        setStatus('idle');
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Speech synthesis failed.');
      setStatus('idle');
    }
  };

  const isSpeaking = status === 'speaking';
  const isLiveActive =
    status === 'connecting' || status === 'listening' || isSpeaking;

  const statusText: Record<VoiceStatus, string> = {
    idle: 'Voice Ready · Click Core to Talk',
    connecting: 'Connecting Jarvis Live Session...',
    listening: 'Listening · Speak Naturally',
    speaking: 'AEGIS Speaking...',
    recording_clip: 'Recording Clip · Click Stop to Send',
    processing: 'Thinking & Synthesizing Voice...',
  };

  const orbScale = 1 + audioLevel * 0.28;

  return (
    <div className="bg-[#0F1624] border border-slate-800/90 rounded-2xl p-5 flex flex-col md:flex-row items-center gap-6">
      {/* Animated Jarvis Voice Core */}
      <div className="relative flex items-center justify-center w-28 h-28 shrink-0">
        <motion.div
          animate={{
            scale: isLiveActive ? [1, 1.22 + audioLevel * 0.25, 1] : [1, 1.06, 1],
            opacity: isLiveActive ? [0.45, 0.15, 0.45] : [0.22, 0.1, 0.22],
          }}
          transition={{
            duration: isSpeaking ? 0.9 : 2.6,
            repeat: Infinity,
            ease: 'easeInOut',
          }}
          className={`absolute inset-0 rounded-full border ${
            isSpeaking
              ? 'border-sky-400/70 bg-sky-500/10'
              : status === 'listening' || status === 'recording_clip'
                ? 'border-emerald-400/70 bg-emerald-500/10'
                : 'border-sky-500/30 bg-sky-500/5'
          }`}
        />

        <motion.div
          animate={{
            scale: orbScale,
            rotate: isLiveActive ? 360 : 0,
          }}
          transition={{
            scale: { type: 'spring', stiffness: 280, damping: 20 },
            rotate: { duration: 18, repeat: Infinity, ease: 'linear' },
          }}
          className="absolute inset-3 rounded-full border border-dashed border-sky-400/35 pointer-events-none"
        />

        <motion.button
          type="button"
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          onClick={startLiveSession}
          aria-label={isLiveActive ? 'Stop Jarvis live voice' : 'Start Jarvis live voice'}
          className={`relative z-10 w-16 h-16 rounded-full flex items-center justify-center transition-colors shadow-lg cursor-pointer ${
            isLiveActive
              ? 'bg-sky-400 text-slate-950'
              : status === 'recording_clip'
                ? 'bg-rose-500 text-white'
                : 'bg-[#16233A] hover:bg-[#1E304F] text-sky-300 border border-sky-500/40'
          }`}
        >
          {isLiveActive ? (
            <Square className="w-5 h-5 fill-current" />
          ) : (
            <Mic className="w-6 h-6" />
          )}
        </motion.button>
      </div>

      {/* Voice Controls & Live Transcript */}
      <div className="flex-1 min-w-0 w-full space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-sm font-semibold text-slate-100">
              AEGIS Voice Assistant
            </div>
            <div className="text-xs text-sky-400">{statusText[status]}</div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={startLiveSession}
              disabled={status === 'recording_clip' || status === 'processing'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                isLiveActive
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30'
                  : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              {isLiveActive ? 'End Live Call' : 'Start Live Voice'}
            </button>

            <button
              type="button"
              onClick={togglePushToTalk}
              disabled={isLiveActive || status === 'processing'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                status === 'recording_clip'
                  ? 'bg-rose-500/20 border-rose-500/50 text-rose-200'
                  : 'bg-[#141D2F] hover:bg-[#1B273F] border-slate-700 text-slate-200'
              }`}
            >
              {status === 'recording_clip' ? (
                <>
                  <MicOff className="w-3.5 h-3.5" />
                  Stop & Send Clip
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5" />
                  Push-to-Talk
                </>
              )}
            </button>

            {latestAgentText && status === 'idle' && (
              <button
                type="button"
                onClick={speakLatestResponse}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#141D2F] hover:bg-[#1B273F] border border-slate-700 text-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
                Speak Update
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setMuted((m) => !m);
                if (!muted) stopPlaybackQueue();
              }}
              aria-label={muted ? 'Unmute voice output' : 'Mute voice output'}
              className="p-1.5 text-slate-400 hover:text-slate-200 bg-[#090D16] border border-slate-800 rounded-lg cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <AnimatePresence mode="wait">
          {(userCaption || agentCaption || toolBanner) && (
            <motion.div
              key={`${userCaption}-${agentCaption}-${toolBanner}`}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="bg-[#090D16] border border-slate-800/80 rounded-xl p-3 space-y-1 text-xs"
            >
              {toolBanner && (
                <div className="text-sky-400 font-mono">{toolBanner}</div>
              )}
              {userCaption && (
                <div className="text-slate-300">
                  <span className="text-slate-500 font-medium">You: </span>
                  {userCaption}
                </div>
              )}
              {agentCaption && (
                <div className="text-slate-100">
                  <span className="text-sky-400 font-medium">AEGIS: </span>
                  {agentCaption}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
