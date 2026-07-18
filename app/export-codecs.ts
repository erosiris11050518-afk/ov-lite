import { Mp3Encoder } from "@breezystack/lamejs";

const clampSample = (value: number) => Math.max(-1, Math.min(1, value));

export function encodeWavPcm(buffer: AudioBuffer, bitDepth: 16 | 24 = 24) {
  const channels = Math.min(2, buffer.numberOfChannels),
    bytesPerSample = bitDepth / 8,
    dataLength = buffer.length * channels * bytesPerSample,
    bytes = new ArrayBuffer(dataLength + 44),
    view = new DataView(bytes);
  const write = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++)
      view.setUint8(offset + index, value.charCodeAt(index));
  };
  write(0, "RIFF");
  view.setUint32(4, dataLength + 36, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, bitDepth, true);
  write(36, "data");
  view.setUint32(40, dataLength, true);
  let offset = 44;
  for (let frame = 0; frame < buffer.length; frame++)
    for (let channel = 0; channel < channels; channel++) {
      const sample = clampSample(buffer.getChannelData(channel)[frame]);
      if (bitDepth === 16) {
        view.setInt16(
          offset,
          Math.round(sample < 0 ? sample * 32768 : sample * 32767),
          true,
        );
        offset += 2;
      } else {
        const pcm = Math.round(
          sample < 0 ? sample * 8_388_608 : sample * 8_388_607,
        );
        view.setUint8(offset, pcm & 0xff);
        view.setUint8(offset + 1, (pcm >> 8) & 0xff);
        view.setUint8(offset + 2, (pcm >> 16) & 0xff);
        offset += 3;
      }
    }
  return new Blob([bytes], { type: "audio/wav" });
}

export async function resampleAudioBuffer(
  buffer: AudioBuffer,
  sampleRate = 44_100,
) {
  if (buffer.sampleRate === sampleRate) return buffer;
  const channels = Math.min(2, buffer.numberOfChannels),
    context = new OfflineAudioContext(
      channels,
      Math.max(1, Math.ceil(buffer.duration * sampleRate)),
      sampleRate,
    ),
    source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
  return context.startRendering();
}

const toInt16 = (source: Float32Array, from: number, size: number) => {
  const result = new Int16Array(size);
  for (let index = 0; index < size; index++) {
    const sample = clampSample(source[from + index] || 0);
    result[index] = Math.round(sample < 0 ? sample * 32768 : sample * 32767);
  }
  return result;
};

export async function encodeMp3(buffer: AudioBuffer, kbps = 192) {
  const channels = Math.min(2, buffer.numberOfChannels),
    encoder = new Mp3Encoder(channels, buffer.sampleRate, kbps),
    left = buffer.getChannelData(0),
    right = channels === 2 ? buffer.getChannelData(1) : left,
    parts: ArrayBuffer[] = [],
    blockSize = 1152;
  const append = (chunk: Uint8Array) => {
    if (!chunk.length) return;
    const copy = new Uint8Array(chunk.length);
    copy.set(chunk);
    parts.push(copy.buffer);
  };
  for (let offset = 0; offset < buffer.length; offset += blockSize) {
    const size = Math.min(blockSize, buffer.length - offset),
      leftBlock = toInt16(left, offset, size);
    append(
      channels === 2
        ? encoder.encodeBuffer(leftBlock, toInt16(right, offset, size))
        : encoder.encodeBuffer(leftBlock),
    );
    if (offset > 0 && offset % (blockSize * 64) === 0)
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  append(encoder.flush());
  return new Blob(parts, { type: "audio/mpeg" });
}
