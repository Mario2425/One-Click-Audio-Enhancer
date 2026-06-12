"use client";

import {
  Activity,
  Check,
  Download,
  FileAudio,
  Gauge,
  LoaderCircle,
  Lock,
  Music2,
  Sparkles,
  Upload,
  Waves,
} from "lucide-react";
import { ChangeEvent, DragEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  analyzeBuffer,
  decodeAudioFile,
  getSpectrogramData,
  enhanceAudioBuffer,
  getWaveformPeaks,
  type AudioMetrics,
  type EnhancedAudio,
  type EnhancePreset,
  type ProcessingOptions,
  type SpectrogramData,
} from "./audio-processing";

type EnhanceState = "idle" | "analyzing" | "ready" | "processing" | "complete" | "error";
type CompareSource = "original" | "enhanced";

const presets: Array<{
  id: EnhancePreset;
  label: string;
  description: string;
}> = [
  {
    id: "voice-clean",
    label: "Voice Clean",
    description: "Balanced cleanup for podcasts, calls, and voice notes.",
  },
  {
    id: "loud-clear",
    label: "Loud & Clear",
    description: "More compression and presence for social video dialogue.",
  },
  {
    id: "repair-light",
    label: "Repair Lightly",
    description: "Gentler polish when the original already sounds decent.",
  },
];

function formatBytes(bytes: number) {
  if (bytes === 0) return "0 B";

  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;

  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60);

  return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`;
}

function formatDb(value: number) {
  if (!Number.isFinite(value)) return "-∞ dB";
  return `${value.toFixed(1)} dB`;
}

function metricDelta(before?: number, after?: number) {
  if (before === undefined || after === undefined) return null;
  const delta = after - before;
  if (Math.abs(delta) < 0.1) return "No major change";
  return `${delta > 0 ? "+" : ""}${delta.toFixed(1)} dB`;
}

function getStatusText(state: EnhanceState) {
  const labels: Record<EnhanceState, string> = {
    idle: "Waiting",
    analyzing: "Analyzing",
    ready: "Ready",
    processing: "Processing",
    complete: "Enhanced",
    error: "Needs attention",
  };

  return labels[state];
}

function MetricCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string | null;
}) {
  return (
    <div className="metric-card">
      <dt>{label}</dt>
      <dd>{value}</dd>
      {detail && <span>{detail}</span>}
    </div>
  );
}

function WaveformStrip({ label, peaks }: { label: string; peaks?: number[] }) {
  return (
    <div className="waveform-strip" aria-label={`${label} waveform`}>
      <span className="waveform-label">{label}</span>
      <div className="waveform-bars">
        {(peaks ?? Array.from({ length: 64 }, () => 0.08)).map((peak, index) => (
          <span
            key={`${label}-${index}`}
            style={{ height: `${Math.max(8, peak * 100)}%` }}
          />
        ))}
      </div>
    </div>
  );
}

function ToggleRow({
  checked,
  description,
  label,
  onChange,
}: {
  checked: boolean;
  description: string;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="toggle-row">
      <input checked={checked} type="checkbox" onChange={(event) => onChange(event.target.checked)} />
      <span className="toggle-control" aria-hidden="true">
        <Check size={13} />
      </span>
      <span>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
    </label>
  );
}

function ManualSlider({
  label,
  max,
  min,
  onChange,
  step = 1,
  suffix,
  value,
}: {
  label: string;
  max: number;
  min: number;
  onChange: (value: number) => void;
  step?: number;
  suffix: string;
  value: number;
}) {
  return (
    <label className="manual-slider">
      <span>
        <strong>{label}</strong>
        <small>
          {value}
          {suffix}
        </small>
      </span>
      <input
        max={max}
        min={min}
        step={step}
        type="range"
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function SpectrogramView({
  data,
  label,
}: {
  data?: SpectrogramData | null;
  label: string;
}) {
  const cells =
    data?.values.flatMap((frame, frameIndex) =>
      frame.map((value, bandIndex) => ({
        bandIndex,
        frameIndex,
        value,
      })),
    ) ?? [];

  return (
    <div className="spectrogram-card">
      <div className="spectrogram-header">
        <strong>{label}</strong>
        <small>
          {data
            ? `${Math.round(data.minFrequency)} Hz - ${(data.maxFrequency / 1000).toFixed(1)} kHz`
            : "Waiting for audio"}
        </small>
      </div>
      <div
        className="spectrogram-grid"
        style={{
          gridTemplateColumns: `repeat(${data?.frames ?? 72}, 1fr)`,
          gridTemplateRows: `repeat(${data?.bands ?? 28}, 1fr)`,
        }}
      >
        {data
          ? cells.map(({ bandIndex, frameIndex, value }) => (
              <span
                key={`${frameIndex}-${bandIndex}`}
                style={{
                  gridColumn: frameIndex + 1,
                  gridRow: (data.bands - bandIndex).toString(),
                  opacity: 0.16 + value * 0.84,
                }}
              />
            ))
          : Array.from({ length: 72 * 28 }, (_, index) => <span key={index} />)}
      </div>
    </div>
  );
}

function getSpectrogramColor(value: number) {
  const liftedValue = Math.max(0, Math.min(1, value)) ** 0.62;
  const stops = [
    [10, 5, 45],
    [68, 10, 104],
    [157, 23, 92],
    [225, 64, 36],
    [250, 180, 28],
    [255, 252, 186],
  ];
  const scaled = liftedValue * (stops.length - 1);
  const index = Math.min(Math.floor(scaled), stops.length - 2);
  const mix = scaled - index;
  const start = stops[index];
  const end = stops[index + 1];

  return `rgb(${Math.round(start[0] + (end[0] - start[0]) * mix)}, ${Math.round(
    start[1] + (end[1] - start[1]) * mix,
  )}, ${Math.round(start[2] + (end[2] - start[2]) * mix)})`;
}

function drawSpectrogramPanel(
  context: CanvasRenderingContext2D,
  data: SpectrogramData,
  label: string,
  x: number,
  y: number,
  width: number,
  height: number,
  duration: number,
) {
  context.fillStyle = "#050509";
  context.fillRect(x, y, width, height);

  const cellWidth = width / data.frames;
  const cellHeight = height / data.bands;

  data.values.forEach((frame, frameIndex) => {
    frame.forEach((value, bandIndex) => {
      context.fillStyle = getSpectrogramColor(value);
      context.globalAlpha = 0.28 + value * 0.72;
      context.fillRect(
        x + frameIndex * cellWidth,
        y + height - (bandIndex + 1) * cellHeight,
        Math.ceil(cellWidth),
        Math.ceil(cellHeight),
      );
    });
  });

  context.globalAlpha = 1;
  context.strokeStyle = "#dadde7";
  context.lineWidth = 1;
  context.strokeRect(x, y, width, height);

  context.fillStyle = "#f6f7fb";
  context.font = "700 15px ui-monospace, SFMono-Regular, Menlo, monospace";
  context.fillText(label, x, y - 14);

  context.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
  context.fillStyle = "#d7d9e4";

  for (let tick = 0; tick <= 4; tick += 1) {
    const progress = tick / 4;
    const tickX = x + progress * width;
    const time = Math.round(progress * duration);

    context.fillRect(tickX, y + height, 1, 6);
    context.fillText(`${time}`, tickX - 6, y + height + 20);
  }

  const frequencyTicks =
    data.scale === "linear"
      ? Array.from(
          { length: Math.floor(data.maxFrequency / 5000) + 1 },
          (_, index) => index * 5000,
        )
      : [100, 480, 1000, 1900, 3000, 6000, 10000, 19000].filter(
          (frequency) => frequency <= data.maxFrequency,
        );

  frequencyTicks.forEach((frequency) => {
    const progress =
      data.scale === "log"
        ? Math.log(frequency / data.minFrequency) / Math.log(data.maxFrequency / data.minFrequency)
        : frequency / data.maxFrequency;
    const tickY = y + height - progress * height;
    const label =
      data.scale === "linear"
        ? `${Math.round(frequency / 1000)}`
        : frequency >= 1000
          ? `${Math.round(frequency / 1000)}k`
          : `${frequency}`;

    context.fillRect(x - 6, tickY, 6, 1);
    context.fillText(label, x - 42, tickY + 4);
    context.fillText(label, x + width + 8, tickY + 4);
  });
}

function downloadSpectrogramReport(
  sourceBuffer: AudioBuffer,
  enhancedBuffer: AudioBuffer,
  fileName: string,
) {
  const original = getSpectrogramData(sourceBuffer, 230, 160, "linear", 45000);
  const enhanced = getSpectrogramData(enhancedBuffer, 230, 160, "linear", 45000);
  const canvas = document.createElement("canvas");
  const width = 1040;
  const height = 760;
  const left = 72;
  const top = 58;
  const plotWidth = 790;
  const plotHeight = 275;
  const gap = 52;
  const colorBarX = 910;
  const colorBarY = 132;
  const colorBarHeight = 430;
  const context = canvas.getContext("2d");

  if (!context) return;

  canvas.width = width;
  canvas.height = height;

  context.fillStyle = "#000000";
  context.fillRect(0, 0, width, height);

  context.fillStyle = "#f6f7fb";
  context.font = "700 18px ui-monospace, SFMono-Regular, Menlo, monospace";
  context.fillText("One-Click Audio Enhancer - Spectrogram Report", left, 30);

  drawSpectrogramPanel(context, original, "Input", left, top, plotWidth, plotHeight, sourceBuffer.duration);
  drawSpectrogramPanel(
    context,
    enhanced,
    "Output",
    left,
    top + plotHeight + gap,
    plotWidth,
    plotHeight,
    enhancedBuffer.duration,
  );

  context.fillStyle = "#f6f7fb";
  context.font = "12px ui-monospace, SFMono-Regular, Menlo, monospace";
  context.fillText("Time (s)", left + plotWidth / 2 - 26, height - 28);
  context.save();
  context.translate(20, top + plotHeight + gap / 2);
  context.rotate(-Math.PI / 2);
  context.fillText("Frequency (kHz)", 0, 0);
  context.restore();

  for (let index = 0; index < colorBarHeight; index += 1) {
    const value = 1 - index / colorBarHeight;
    context.fillStyle = getSpectrogramColor(value);
    context.fillRect(colorBarX, colorBarY + index, 22, 1);
  }

  context.strokeStyle = "#dadde7";
  context.strokeRect(colorBarX, colorBarY, 22, colorBarHeight);
  context.fillStyle = "#f6f7fb";
  context.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";

  for (let tick = 0; tick <= 12; tick += 1) {
    const db = -tick * 10;
    const tickY = colorBarY + (tick / 12) * colorBarHeight;
    context.fillRect(colorBarX + 24, tickY, 6, 1);
    context.fillText(`${db}`, colorBarX + 36, tickY + 4);
  }

  context.fillText("dBFS", colorBarX + 34, colorBarY + colorBarHeight + 24);

  const link = document.createElement("a");
  const safeName = fileName.replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "-").toLowerCase();
  link.href = canvas.toDataURL("image/jpeg", 0.92);
  link.download = `${safeName || "audio"}-spectrogram-report.jpg`;
  link.click();
}

export default function Home() {
  const originalAudioRef = useRef<HTMLAudioElement | null>(null);
  const enhancedAudioRef = useRef<HTMLAudioElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceBuffer, setSourceBuffer] = useState<AudioBuffer | null>(null);
  const [sourceMetrics, setSourceMetrics] = useState<AudioMetrics | null>(null);
  const [sourcePeaks, setSourcePeaks] = useState<number[] | null>(null);
  const [sourceSpectrogram, setSourceSpectrogram] = useState<SpectrogramData | null>(null);
  const [enhancedAudio, setEnhancedAudio] = useState<EnhancedAudio | null>(null);
  const [preset, setPreset] = useState<EnhancePreset>("voice-clean");
  const [options, setOptions] = useState<ProcessingOptions>({
    compression: 52,
    highPassHz: 85,
    monoOutput: true,
    mode: "auto",
    outputGainDb: 2.5,
    peakCeilingDb: -1,
    presenceDb: 2.8,
    trimSilence: true,
  });
  const [supporterReportOpen, setSupporterReportOpen] = useState(false);
  const [compareSource, setCompareSource] = useState<CompareSource>("original");
  const [state, setState] = useState<EnhanceState>("idle");
  const [message, setMessage] = useState("Choose an audio file to begin.");

  const selectedPreset = useMemo(
    () => presets.find((item) => item.id === preset) ?? presets[0],
    [preset],
  );

  useEffect(() => {
    return () => {
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    };
  }, [sourceUrl]);

  useEffect(() => {
    return () => {
      if (enhancedAudio?.url) URL.revokeObjectURL(enhancedAudio.url);
    };
  }, [enhancedAudio?.url]);

  async function loadSelectedFile(selectedFile: File | null) {
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    if (enhancedAudio?.url) URL.revokeObjectURL(enhancedAudio.url);

    setFile(selectedFile);
    setSourceBuffer(null);
    setSourceMetrics(null);
    setSourcePeaks(null);
    setSourceSpectrogram(null);
    setEnhancedAudio(null);
    setCompareSource("original");

    if (!selectedFile) {
      setSourceUrl(null);
      setState("idle");
      setMessage("Choose an audio file to begin.");
      return;
    }

    setState("analyzing");
    setMessage("Reading file metadata and waveform levels...");
    setSourceUrl(URL.createObjectURL(selectedFile));

    try {
      const decodedBuffer = await decodeAudioFile(selectedFile);
      setSourceBuffer(decodedBuffer);
      setSourceMetrics(analyzeBuffer(decodedBuffer));
      setSourcePeaks(getWaveformPeaks(decodedBuffer));
      setSourceSpectrogram(getSpectrogramData(decodedBuffer));
      setState("ready");
      setMessage("Analysis complete. Pick a preset and enhance.");
    } catch {
      setState("error");
      setMessage("That file could not be decoded in this browser. Try WAV, MP3, M4A, or AAC.");
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    void loadSelectedFile(event.target.files?.[0] ?? null);
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    void loadSelectedFile(event.dataTransfer.files?.[0] ?? null);
  }

  function updateOption(key: keyof ProcessingOptions, value: boolean) {
    setOptions((currentOptions) => ({
      ...currentOptions,
      [key]: value,
    }));

    if (enhancedAudio?.url) URL.revokeObjectURL(enhancedAudio.url);
    setEnhancedAudio(null);
    setCompareSource("original");

    if (sourceBuffer) {
      setState("ready");
      setMessage("Settings changed. Run enhancement again to update the output.");
    }
  }

  function updateProcessingMode(mode: ProcessingOptions["mode"]) {
    setOptions((currentOptions) => ({
      ...currentOptions,
      mode,
    }));

    if (enhancedAudio?.url) URL.revokeObjectURL(enhancedAudio.url);
    setEnhancedAudio(null);
    setCompareSource("original");

    if (sourceBuffer) {
      setState("ready");
      setMessage(`${mode === "manual" ? "Manual" : "One-click"} mode selected. Run enhancement again.`);
    }
  }

  function updateManualOption(key: keyof ProcessingOptions, value: number) {
    setOptions((currentOptions) => ({
      ...currentOptions,
      [key]: value,
      mode: "manual",
    }));

    if (enhancedAudio?.url) URL.revokeObjectURL(enhancedAudio.url);
    setEnhancedAudio(null);
    setCompareSource("original");

    if (sourceBuffer) {
      setState("ready");
      setMessage("Manual setting changed. Run enhancement again to update the output.");
    }
  }

  function switchCompareSource(nextSource: CompareSource) {
    if (nextSource === compareSource) return;

    const currentAudio =
      compareSource === "original" ? originalAudioRef.current : enhancedAudioRef.current;
    const nextAudio = nextSource === "original" ? originalAudioRef.current : enhancedAudioRef.current;
    const currentTime = currentAudio?.currentTime ?? 0;
    const wasPlaying = Boolean(currentAudio && !currentAudio.paused);

    currentAudio?.pause();
    setCompareSource(nextSource);

    window.setTimeout(() => {
      if (!nextAudio) return;

      nextAudio.currentTime = Math.min(currentTime, nextAudio.duration || currentTime);

      if (wasPlaying) {
        void nextAudio.play();
      }
    }, 0);
  }

  function pauseOtherComparePlayer(source: CompareSource) {
    const otherAudio = source === "original" ? enhancedAudioRef.current : originalAudioRef.current;
    otherAudio?.pause();
  }

  async function handleEnhance() {
    if (!file || !sourceBuffer || state === "processing") return;

    if (enhancedAudio?.url) URL.revokeObjectURL(enhancedAudio.url);

    setState("processing");
    setMessage(
      `Running ${options.mode === "manual" ? "Manual" : selectedPreset.label} processing...`,
    );
    setEnhancedAudio(null);

    try {
      const result = await enhanceAudioBuffer(sourceBuffer, file.name, preset, options);
      setEnhancedAudio(result);
      setState("complete");
      setMessage("Enhanced WAV is ready to preview and download.");
    } catch {
      setState("error");
      setMessage("Enhancement failed. Try a shorter file or a different browser-supported format.");
    }
  }

  return (
    <main className="shell">
      <section className="hero" aria-labelledby="page-title">
        <div className="hero-copy">
          <p className="eyebrow">Browser-powered voice cleanup</p>
          <h1 id="page-title">One-Click Audio Enhancer</h1>
          <p className="lede">
            Clean up voice recordings with high-pass filtering, tone shaping, compression, and
            peak-safe WAV export directly in the browser.
          </p>
        </div>

        <div className="hero-meter" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
          <span />
          <span />
          <span />
          <span />
        </div>
      </section>

      <section className="workspace" aria-label="Audio enhancer workspace">
        <aside className="control-panel">
          <label
            className="dropzone"
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleDrop}
          >
            <input
              accept="audio/*"
              className="file-input"
              type="file"
              onChange={handleFileChange}
            />
            <Upload aria-hidden="true" size={28} />
            <span className="dropzone-title">Choose audio</span>
            <span className="dropzone-copy">MP3, WAV, M4A, AAC, or FLAC</span>
          </label>

          <div className="preset-group" aria-label="Enhancement preset">
            <div className="mode-switch" aria-label="Processing mode">
              <button
                className={options.mode === "auto" ? "mode-button mode-active" : "mode-button"}
                type="button"
                onClick={() => updateProcessingMode("auto")}
              >
                One-click
              </button>
              <button
                className={options.mode === "manual" ? "mode-button mode-active" : "mode-button"}
                type="button"
                onClick={() => updateProcessingMode("manual")}
              >
                Manual
              </button>
            </div>
            {presets.map((item) => (
              <button
                className={item.id === preset ? "preset-button preset-active" : "preset-button"}
                key={item.id}
                type="button"
                onClick={() => {
                  setPreset(item.id);
                  if (enhancedAudio?.url) URL.revokeObjectURL(enhancedAudio.url);
                  setEnhancedAudio(null);
                  setCompareSource("original");
                  if (sourceBuffer) {
                    setState("ready");
                    setMessage("Preset changed. Run enhancement again to update the output.");
                  }
                }}
              >
                <span>{item.label}</span>
                <small>{item.description}</small>
              </button>
            ))}
          </div>

          <div className="option-group" aria-label="Processing options">
            <ToggleRow
              checked={options.trimSilence}
              description="Trim leading and trailing dead air before export."
              label="Auto trim silence"
              onChange={(checked) => updateOption("trimSilence", checked)}
            />
            <ToggleRow
              checked={options.monoOutput}
              description="Export voice-focused files as clean mono WAV."
              label="Voice mono export"
              onChange={(checked) => updateOption("monoOutput", checked)}
            />
          </div>

          {options.mode === "manual" && (
            <div className="manual-panel" aria-label="Manual processing controls">
              <ManualSlider
                label="Rumble Cut"
                max={160}
                min={40}
                suffix=" Hz"
                value={options.highPassHz}
                onChange={(value) => updateManualOption("highPassHz", value)}
              />
              <ManualSlider
                label="Clarity"
                max={6}
                min={-2}
                step={0.5}
                suffix=" dB"
                value={options.presenceDb}
                onChange={(value) => updateManualOption("presenceDb", value)}
              />
              <ManualSlider
                label="Smoothness"
                max={100}
                min={0}
                suffix="%"
                value={options.compression}
                onChange={(value) => updateManualOption("compression", value)}
              />
              <ManualSlider
                label="Loudness"
                max={6}
                min={-3}
                step={0.5}
                suffix=" dB"
                value={options.outputGainDb}
                onChange={(value) => updateManualOption("outputGainDb", value)}
              />
              <ManualSlider
                label="Peak Safety"
                max={-0.3}
                min={-3}
                step={0.1}
                suffix=" dB"
                value={options.peakCeilingDb}
                onChange={(value) => updateManualOption("peakCeilingDb", value)}
              />
            </div>
          )}

          <button
            className="primary-action"
            disabled={!sourceBuffer || state === "processing" || state === "analyzing"}
            type="button"
            onClick={handleEnhance}
          >
            {state === "processing" ? (
              <LoaderCircle aria-hidden="true" className="spin" size={20} />
            ) : (
              <Sparkles aria-hidden="true" size={20} />
            )}
            <span>{state === "processing" ? "Enhancing..." : "Enhance Audio"}</span>
          </button>
        </aside>

        <section className="preview-panel">
          <div className="panel-header">
            <div>
              <p className="panel-kicker">Current session</p>
              <h2>{file ? file.name : "No audio selected"}</h2>
            </div>
            <span className={`status-pill status-${state}`}>{getStatusText(state)}</span>
          </div>

          <p className="session-message">{message}</p>

          <div className="waveform-compare" aria-label="Waveform comparison">
            <WaveformStrip label="Original" peaks={sourcePeaks ?? undefined} />
            <WaveformStrip label="Enhanced" peaks={enhancedAudio?.peaks} />
          </div>

          <article className="ab-player">
            <div className="player-heading">
              <Gauge aria-hidden="true" size={20} />
              <h3>A/B Compare</h3>
            </div>
            <div className="compare-switch" aria-label="Compare source">
              <button
                className={
                  compareSource === "original" ? "compare-button compare-active" : "compare-button"
                }
                disabled={!sourceUrl}
                type="button"
                onClick={() => switchCompareSource("original")}
              >
                Original
              </button>
              <button
                className={
                  compareSource === "enhanced" ? "compare-button compare-active" : "compare-button"
                }
                disabled={!enhancedAudio}
                type="button"
                onClick={() => switchCompareSource("enhanced")}
              >
                Enhanced
              </button>
            </div>
            <div className="compare-audio-stack">
              {sourceUrl ? (
                <audio
                  controls
                  className={compareSource === "original" ? "compare-audio-active" : ""}
                  ref={originalAudioRef}
                  src={sourceUrl}
                  onPlay={() => pauseOtherComparePlayer("original")}
                >
                  Your browser does not support the audio element.
                </audio>
              ) : (
                <div className="empty-player">Upload a file to enable A/B playback.</div>
              )}
              {enhancedAudio && (
                <audio
                  controls
                  className={compareSource === "enhanced" ? "compare-audio-active" : ""}
                  ref={enhancedAudioRef}
                  src={enhancedAudio.url}
                  onPlay={() => pauseOtherComparePlayer("enhanced")}
                >
                  Your browser does not support the audio element.
                </audio>
              )}
            </div>
          </article>

          <div className="player-grid">
            <article className="player-card">
              <div className="player-heading">
                <FileAudio aria-hidden="true" size={20} />
                <h3>Original</h3>
              </div>
              {sourceUrl ? (
                <audio controls src={sourceUrl}>
                  Your browser does not support the audio element.
                </audio>
              ) : (
                <div className="empty-player">Upload a file to preview the original.</div>
              )}
            </article>

            <article className="player-card player-card-strong">
              <div className="player-heading">
                <Waves aria-hidden="true" size={20} />
                <h3>Enhanced WAV</h3>
              </div>
              {enhancedAudio ? (
                <>
                  <audio controls src={enhancedAudio.url}>
                    Your browser does not support the audio element.
                  </audio>
                  <a className="download-action" download={enhancedAudio.fileName} href={enhancedAudio.url}>
                    <Download aria-hidden="true" size={18} />
                    <span>Download WAV</span>
                  </a>
                  <button className="mp3-action" disabled type="button">
                    <Music2 aria-hidden="true" size={18} />
                    <span>MP3 export</span>
                    <small>Supporter soon</small>
                  </button>
                </>
              ) : (
                <div className="empty-player">Run enhancement to generate a downloadable WAV.</div>
              )}
            </article>
          </div>

          <dl className="metric-grid">
            <MetricCard
              detail={file ? formatBytes(file.size) : null}
              label="Duration"
              value={sourceMetrics ? formatDuration(sourceMetrics.duration) : "--"}
            />
            <MetricCard
              detail={
                enhancedAudio
                  ? metricDelta(sourceMetrics?.peakDb, enhancedAudio.metrics.peakDb)
                  : `${options.peakCeilingDb} dB peak target`
              }
              label="Peak"
              value={enhancedAudio ? formatDb(enhancedAudio.metrics.peakDb) : sourceMetrics ? formatDb(sourceMetrics.peakDb) : "--"}
            />
            <MetricCard
              detail={enhancedAudio ? metricDelta(sourceMetrics?.rmsDb, enhancedAudio.metrics.rmsDb) : "Level estimate"}
              label="RMS"
              value={enhancedAudio ? formatDb(enhancedAudio.metrics.rmsDb) : sourceMetrics ? formatDb(sourceMetrics.rmsDb) : "--"}
            />
            <MetricCard
              detail={enhancedAudio ? `${enhancedAudio.metrics.channels} output channel(s)` : sourceMetrics ? `${sourceMetrics.channels} input channel(s)` : "Channel count"}
              label="Channels"
              value={enhancedAudio ? `${enhancedAudio.metrics.channels}` : sourceMetrics ? `${sourceMetrics.channels}` : "--"}
            />
          </dl>
        </section>
      </section>

      <section className="detail-band" aria-label="Enhancement details">
        <div className="chain-panel">
          <div className="section-heading">
            <Activity aria-hidden="true" size={20} />
            <h2>Processing Chain</h2>
          </div>
          <ol className="chain-list">
            <li>Decode browser-supported audio</li>
            <li>High-pass low rumble</li>
            <li>Shape voice presence and air</li>
            <li>Compress uneven loudness</li>
            <li>Normalize peak-safe WAV output</li>
          </ol>
        </div>

        <div className="coffee-panel">
          <div className="section-heading">
            <Lock aria-hidden="true" size={20} />
            <h2>Supporter Audio Report</h2>
          </div>
          {supporterReportOpen ? (
            <div className="supporter-report">
              <dl>
                <MetricCard
                  detail="Quietest 10% window estimate"
                  label="Noise Floor"
                  value={sourceMetrics ? formatDb(sourceMetrics.noiseFloorDb) : "--"}
                />
                <MetricCard
                  detail="Samples close to full scale"
                  label="Clipping"
                  value={sourceMetrics ? `${sourceMetrics.clippingPercent.toFixed(3)}%` : "--"}
                />
              </dl>
              <div className="spectral-preview" aria-label="Supporter spectrogram preview">
                <SpectrogramView data={sourceSpectrogram} label="Original Spectrogram" />
                <SpectrogramView data={enhancedAudio?.spectrogram} label="Enhanced Spectrogram" />
              </div>
              <button
                className="secondary-action"
                disabled={!sourceBuffer || !enhancedAudio}
                type="button"
                onClick={() => {
                  if (!sourceBuffer || !enhancedAudio || !file) return;
                  downloadSpectrogramReport(sourceBuffer, enhancedAudio.buffer, file.name);
                }}
              >
                <Download aria-hidden="true" size={18} />
                <span>Download JPG report</span>
              </button>
            </div>
          ) : (
            <>
              <p>
                Keep the main tool simple, then reward supporters with the nerdier view: visual
                report, noise-floor estimate, clipping warnings, and spectrogram-style preview.
              </p>
              <button
                className="secondary-action"
                type="button"
                onClick={() => setSupporterReportOpen(true)}
              >
                <Gauge aria-hidden="true" size={18} />
                <span>Preview supporter report</span>
              </button>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
