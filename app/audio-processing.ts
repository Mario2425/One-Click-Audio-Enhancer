export type EnhancePreset = "voice-clean" | "loud-clear" | "repair-light";
export type ProcessingMode = "auto" | "manual";

export type AudioMetrics = {
  duration: number;
  sampleRate: number;
  channels: number;
  peakDb: number;
  rmsDb: number;
  noiseFloorDb: number;
  clippingPercent: number;
};

export type SpectrogramData = {
  bands: number;
  frames: number;
  maxFrequency: number;
  minFrequency: number;
  scale: "linear" | "log";
  values: number[][];
};

export type ProcessingOptions = {
  highPassHz: number;
  outputGainDb: number;
  peakCeilingDb: number;
  presenceDb: number;
  compression: number;
  monoOutput: boolean;
  mode: ProcessingMode;
  trimSilence: boolean;
};

export type EnhancedAudio = {
  blob: Blob;
  buffer: AudioBuffer;
  url: string;
  metrics: AudioMetrics;
  peaks: number[];
  spectrogram: SpectrogramData;
  fileName: string;
};

function amplitudeToDb(value: number) {
  if (value <= 0) return -Infinity;
  return 20 * Math.log10(value);
}

function getWindowRms(values: Float32Array, start: number, end: number) {
  let sum = 0;

  for (let index = start; index < end; index += 1) {
    sum += values[index] ** 2;
  }

  return Math.sqrt(sum / Math.max(end - start, 1));
}

export function analyzeBuffer(buffer: AudioBuffer): AudioMetrics {
  let peak = 0;
  let sumSquares = 0;
  let totalSamples = 0;
  let clippedSamples = 0;
  const windowRmsValues: number[] = [];
  const windowSize = Math.max(Math.floor(buffer.sampleRate * 0.05), 1);

  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const channelData = buffer.getChannelData(channel);

    for (let index = 0; index < channelData.length; index += 1) {
      const value = Math.abs(channelData[index]);
      peak = Math.max(peak, value);
      sumSquares += value ** 2;
      totalSamples += 1;

      if (value >= 0.999) {
        clippedSamples += 1;
      }
    }

    for (let start = 0; start < channelData.length; start += windowSize) {
      const end = Math.min(start + windowSize, channelData.length);
      windowRmsValues.push(getWindowRms(channelData, start, end));
    }
  }

  const rms = Math.sqrt(sumSquares / Math.max(totalSamples, 1));
  const sortedWindows = windowRmsValues.sort((a, b) => a - b);
  const quietWindowCount = Math.max(Math.floor(sortedWindows.length * 0.1), 1);
  const quietAverage =
    sortedWindows.slice(0, quietWindowCount).reduce((total, value) => total + value, 0) /
    quietWindowCount;

  return {
    duration: buffer.duration,
    sampleRate: buffer.sampleRate,
    channels: buffer.numberOfChannels,
    peakDb: amplitudeToDb(peak),
    rmsDb: amplitudeToDb(rms),
    noiseFloorDb: amplitudeToDb(quietAverage),
    clippingPercent: (clippedSamples / Math.max(totalSamples, 1)) * 100,
  };
}

export function getWaveformPeaks(buffer: AudioBuffer, barCount = 96) {
  const peaks: number[] = [];
  const samplesPerBar = Math.max(Math.floor(buffer.length / barCount), 1);

  for (let bar = 0; bar < barCount; bar += 1) {
    const start = bar * samplesPerBar;
    const end = Math.min(start + samplesPerBar, buffer.length);
    let peak = 0;

    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      const channelData = buffer.getChannelData(channel);

      for (let index = start; index < end; index += 1) {
        peak = Math.max(peak, Math.abs(channelData[index]));
      }
    }

    peaks.push(Math.min(peak, 1));
  }

  const maxPeak = Math.max(...peaks, 0.001);
  return peaks.map((peak) => peak / maxPeak);
}

function getMonoSample(buffer: AudioBuffer, index: number) {
  let sample = 0;

  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    sample += buffer.getChannelData(channel)[index] ?? 0;
  }

  return sample / buffer.numberOfChannels;
}

export function getSpectrogramData(
  buffer: AudioBuffer,
  frameCount = 72,
  bandCount = 36,
  scale: "linear" | "log" = "log",
  maxFrequencyHz = 20000,
) {
  const minFrequency = 80;
  const maxFrequency = Math.min(maxFrequencyHz, buffer.sampleRate / 2);
  const windowSize = Math.min(1024, Math.max(128, 2 ** Math.floor(Math.log2(buffer.length || 1))));
  const frameStep = Math.max(Math.floor((buffer.length - windowSize) / Math.max(frameCount - 1, 1)), 1);
  const values: number[][] = [];
  let maxMagnitude = 0;

  for (let frame = 0; frame < frameCount; frame += 1) {
    const start = Math.min(frame * frameStep, Math.max(buffer.length - windowSize, 0));
    const row: number[] = [];

    for (let band = 0; band < bandCount; band += 1) {
      const bandProgress = band / Math.max(bandCount - 1, 1);
      const frequency =
        scale === "linear"
          ? minFrequency + (maxFrequency - minFrequency) * bandProgress
          : minFrequency * (maxFrequency / minFrequency) ** bandProgress;
      let real = 0;
      let imaginary = 0;

      for (let index = 0; index < windowSize; index += 1) {
        const sampleIndex = Math.min(start + index, buffer.length - 1);
        const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / Math.max(windowSize - 1, 1));
        const angle = (2 * Math.PI * frequency * index) / buffer.sampleRate;
        const sample = getMonoSample(buffer, sampleIndex) * window;

        real += sample * Math.cos(angle);
        imaginary -= sample * Math.sin(angle);
      }

      const magnitude = Math.sqrt(real ** 2 + imaginary ** 2) / windowSize;
      maxMagnitude = Math.max(maxMagnitude, magnitude);
      row.push(magnitude);
    }

    values.push(row);
  }

  const dbValues = values.map((row) =>
    row.map((value) => 20 * Math.log10(value / Math.max(maxMagnitude, 0.000001) + 0.000001)),
  );
  const sortedDbValues = dbValues.flat().sort((a, b) => a - b);
  const hotIndex = Math.min(Math.floor(sortedDbValues.length * 0.996), sortedDbValues.length - 1);
  const hotDb = sortedDbValues[hotIndex] ?? 0;
  const floorDb = hotDb - 96;
  const normalizedValues = dbValues.map((row) =>
    row.map((db) => {
      const normalized = Math.max(0, Math.min(1, (db - floorDb) / (hotDb - floorDb || 1)));

      return normalized ** 0.52;
    }),
  );

  return {
    bands: bandCount,
    frames: frameCount,
    maxFrequency,
    minFrequency,
    scale,
    values: normalizedValues,
  };
}

export async function decodeAudioFile(file: File) {
  const arrayBuffer = await file.arrayBuffer();
  const audioContext = new AudioContext();

  try {
    return await audioContext.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await audioContext.close();
  }
}

function cloneBuffer(buffer: AudioBuffer) {
  const clone = new AudioBuffer({
    length: buffer.length,
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
  });

  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    clone.copyToChannel(buffer.getChannelData(channel), channel);
  }

  return clone;
}

function trimSilence(buffer: AudioBuffer) {
  const threshold = 10 ** (-52 / 20);
  const padding = Math.floor(buffer.sampleRate * 0.12);
  let first = 0;
  let last = buffer.length - 1;

  while (first < buffer.length) {
    let loudEnough = false;

    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      if (Math.abs(buffer.getChannelData(channel)[first]) > threshold) {
        loudEnough = true;
        break;
      }
    }

    if (loudEnough) break;
    first += 1;
  }

  while (last > first) {
    let loudEnough = false;

    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      if (Math.abs(buffer.getChannelData(channel)[last]) > threshold) {
        loudEnough = true;
        break;
      }
    }

    if (loudEnough) break;
    last -= 1;
  }

  const start = Math.max(first - padding, 0);
  const end = Math.min(last + padding, buffer.length - 1);
  const length = Math.max(end - start + 1, 1);

  if (length >= buffer.length * 0.995) {
    return cloneBuffer(buffer);
  }

  const trimmed = new AudioBuffer({
    length,
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
  });

  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    trimmed.copyToChannel(buffer.getChannelData(channel).slice(start, end + 1), channel);
  }

  return trimmed;
}

function mixDownToMono(buffer: AudioBuffer) {
  if (buffer.numberOfChannels === 1) return cloneBuffer(buffer);

  const mono = new AudioBuffer({
    length: buffer.length,
    numberOfChannels: 1,
    sampleRate: buffer.sampleRate,
  });
  const output = mono.getChannelData(0);

  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const input = buffer.getChannelData(channel);

    for (let index = 0; index < input.length; index += 1) {
      output[index] += input[index] / buffer.numberOfChannels;
    }
  }

  return mono;
}

function connectVoiceChain(
  context: OfflineAudioContext,
  source: AudioBufferSourceNode,
  preset: EnhancePreset,
  options: ProcessingOptions,
) {
  const isManual = options.mode === "manual";
  const compressionAmount = isManual
    ? options.compression
    : preset === "loud-clear"
      ? 72
      : preset === "voice-clean"
        ? 52
        : 26;
  const compressionRatio = 1.6 + (compressionAmount / 100) * 3.6;
  const compressionThreshold = -18 - (compressionAmount / 100) * 18;

  const highPass = new BiquadFilterNode(context, {
    frequency: isManual ? options.highPassHz : preset === "repair-light" ? 65 : 85,
    Q: 0.7,
    type: "highpass",
  });
  const lowShelf = new BiquadFilterNode(context, {
    frequency: 180,
    gain: preset === "repair-light" ? -0.8 : -1.8,
    type: "lowshelf",
  });
  const presence = new BiquadFilterNode(context, {
    frequency: preset === "loud-clear" ? 3600 : 3200,
    gain: isManual ? options.presenceDb : preset === "repair-light" ? 1.2 : 2.8,
    Q: 0.9,
    type: "peaking",
  });
  const air = new BiquadFilterNode(context, {
    frequency: 9500,
    gain: preset === "repair-light" ? 0.4 : 1.1,
    type: "highshelf",
  });
  const compressor = new DynamicsCompressorNode(context, {
    attack: 0.008,
    knee: preset === "repair-light" ? 22 : 18,
    ratio: compressionRatio,
    release: 0.18,
    threshold: compressionThreshold,
  });
  const makeupGain = new GainNode(context, {
    gain: isManual
      ? 10 ** (options.outputGainDb / 20)
      : preset === "loud-clear"
        ? 1.5
        : preset === "voice-clean"
          ? 1.32
          : 1.08,
  });

  source
    .connect(highPass)
    .connect(lowShelf)
    .connect(presence)
    .connect(air)
    .connect(compressor)
    .connect(makeupGain)
    .connect(context.destination);
}

function normalizeBuffer(buffer: AudioBuffer, peakCeilingDb: number) {
  const targetPeak = 10 ** (peakCeilingDb / 20);
  let peak = 0;

  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const channelData = buffer.getChannelData(channel);

    for (let index = 0; index < channelData.length; index += 1) {
      peak = Math.max(peak, Math.abs(channelData[index]));
    }
  }

  if (peak === 0) return;

  const gain = Math.min(targetPeak / peak, 4);

  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const channelData = buffer.getChannelData(channel);

    for (let index = 0; index < channelData.length; index += 1) {
      channelData[index] = Math.max(Math.min(channelData[index] * gain, targetPeak), -targetPeak);
    }
  }
}

function writeString(view: DataView, offset: number, value: string) {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}

export function encodeWav(buffer: AudioBuffer) {
  const channels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataLength = buffer.length * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(arrayBuffer);
  let offset = 0;

  writeString(view, offset, "RIFF");
  offset += 4;
  view.setUint32(offset, 36 + dataLength, true);
  offset += 4;
  writeString(view, offset, "WAVE");
  offset += 4;
  writeString(view, offset, "fmt ");
  offset += 4;
  view.setUint32(offset, 16, true);
  offset += 4;
  view.setUint16(offset, 1, true);
  offset += 2;
  view.setUint16(offset, channels, true);
  offset += 2;
  view.setUint32(offset, sampleRate, true);
  offset += 4;
  view.setUint32(offset, sampleRate * blockAlign, true);
  offset += 4;
  view.setUint16(offset, blockAlign, true);
  offset += 2;
  view.setUint16(offset, bytesPerSample * 8, true);
  offset += 2;
  writeString(view, offset, "data");
  offset += 4;
  view.setUint32(offset, dataLength, true);
  offset += 4;

  for (let index = 0; index < buffer.length; index += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = Math.max(-1, Math.min(1, buffer.getChannelData(channel)[index]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += bytesPerSample;
    }
  }

  return new Blob([arrayBuffer], { type: "audio/wav" });
}

export async function enhanceAudioBuffer(
  inputBuffer: AudioBuffer,
  fileName: string,
  preset: EnhancePreset,
  options: ProcessingOptions,
): Promise<EnhancedAudio> {
  const preparedBuffer = options.trimSilence ? trimSilence(inputBuffer) : cloneBuffer(inputBuffer);
  const context = new OfflineAudioContext(
    preparedBuffer.numberOfChannels,
    preparedBuffer.length,
    preparedBuffer.sampleRate,
  );
  const source = new AudioBufferSourceNode(context, { buffer: preparedBuffer });

  connectVoiceChain(context, source, preset, options);
  source.start();

  const renderedBuffer = options.monoOutput
    ? mixDownToMono(await context.startRendering())
    : await context.startRendering();

  normalizeBuffer(renderedBuffer, options.peakCeilingDb);

  const blob = encodeWav(renderedBuffer);
  const safeName = fileName.replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "-").toLowerCase();

  return {
    blob,
    buffer: renderedBuffer,
    fileName: `${safeName || "enhanced-audio"}-enhanced.wav`,
    metrics: analyzeBuffer(renderedBuffer),
    peaks: getWaveformPeaks(renderedBuffer),
    spectrogram: getSpectrogramData(renderedBuffer),
    url: URL.createObjectURL(blob),
  };
}
