import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ensureWindowsMicScript, micErrorText, nativeMicAvailable, parseMicLine, pcmLevel, readWavPcm16k, WINDOWS_MIC_PS1 } from '../src/core/voice/mic';

/** (0.7.44) Thu âm trên máy: tách dòng của tiến trình PowerShell, tệp .ps1, đọc WAV cho `locaith dictate --file`, mức to. */
function wav(o: { rate?: number; channels?: number; bits?: number; samples?: number[] } = {}): Uint8Array {
  const rate = o.rate ?? 16000;
  const channels = o.channels ?? 1;
  const bits = o.bits ?? 16;
  const samples = o.samples ?? [0, 1000, -1000, 32767];
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(s, i * 2));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE((rate * channels * bits) / 8, 28);
  h.writeUInt16LE((channels * bits) / 8, 32);
  h.writeUInt16LE(bits, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(data.length, 40);
  return new Uint8Array(Buffer.concat([h, data]));
}

describe('dòng của tiến trình thu âm Windows', () => {
  it('READY / END / ERR / A <base64>; dòng lạ bỏ qua', () => {
    expect(parseMicLine('READY\r')).toEqual({ kind: 'ready' });
    expect(parseMicLine('END')).toEqual({ kind: 'end' });
    expect(parseMicLine('ERR open 2')).toEqual({ kind: 'error', message: 'open 2' });
    const a = parseMicLine('A AQIDBA==');
    expect(a?.kind).toBe('audio');
    expect(Array.from((a as { pcm: Uint8Array }).pcm)).toEqual([1, 2, 3, 4]);
    expect(parseMicLine('')).toBeNull();
    expect(parseMicLine('WARNING: something')).toBeNull();
  });

  it('lỗi waveInOpen → câu dễ hiểu (không có micro / micro bận / quyền riêng tư)', () => {
    expect(micErrorText('open 2')).toMatch(/Không thấy micro/);
    expect(micErrorText('open 4')).toMatch(/chương trình khác/);
    expect(micErrorText('start 1')).toMatch(/Quyền riêng tư/);
    expect(micErrorText('open 2', 'en')).toMatch(/No microphone/);
  });
});

describe('tệp PowerShell thu âm', () => {
  it('ghi kèm BOM (PowerShell 5.1 đọc đúng chữ tiếng Việt), không ghi lại khi không đổi; dùng waveIn 16 kHz mono 16 bit, dừng theo stdin', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-mic-'));
    const f = ensureWindowsMicScript(dir);
    const raw = fs.readFileSync(f);
    expect(raw.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const t1 = fs.statSync(f).mtimeMs;
    ensureWindowsMicScript(dir);
    expect(fs.statSync(f).mtimeMs).toBe(t1);
    expect(WINDOWS_MIC_PS1).toContain('nSamplesPerSec = 16000');
    expect(WINDOWS_MIC_PS1).toContain('wBitsPerSample = 16');
    expect(WINDOWS_MIC_PS1).toContain('Console.In.ReadLine()');
    expect(WINDOWS_MIC_PS1).toContain('[LocaithMic]::Run([int]$args[0])');
  });

  it('máy thu âm được không: Windows luôn có; Linux cần arecord/parecord; macOS không', () => {
    expect(nativeMicAvailable('win32')).toBe(true);
    expect(nativeMicAvailable('linux', (c) => c === 'parecord')).toBe(true);
    expect(nativeMicAvailable('linux', () => false)).toBe(false);
    expect(nativeMicAvailable('darwin', () => true)).toBe(false);
  });
});

describe('WAV và mức to', () => {
  it('đọc WAV PCM 16 bit mono 16 kHz; sai định dạng thì báo rõ', () => {
    const pcm = readWavPcm16k(wav());
    expect(pcm.byteLength).toBe(8);
    expect(() => readWavPcm16k(wav({ rate: 44100 }))).toThrow(/16 kHz.*44100 Hz/);
    expect(() => readWavPcm16k(wav({ channels: 2 }))).toThrow(/2 kênh/);
    expect(() => readWavPcm16k(new Uint8Array([1, 2, 3]))).toThrow(/Không phải tệp WAV/);
  });

  it('mức to RMS 0–1: im lặng = 0, sóng to > 0,5', () => {
    expect(pcmLevel(new Uint8Array(320))).toBe(0);
    const loud = Buffer.alloc(320);
    for (let i = 0; i < 160; i++) loud.writeInt16LE(i % 2 ? 30000 : -30000, i * 2);
    expect(pcmLevel(new Uint8Array(loud))).toBeGreaterThan(0.5);
  });
});
