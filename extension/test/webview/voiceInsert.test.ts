import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyVoiceText, joinVoice, voiceClock } from '../../webview/src/voiceInsert';
import { parseArgs, UsageError } from '../../src/cli/args';

/** (0.7.44) Chèn chữ «nói để nhập» vào ô nhập; nút micro; lệnh `locaith dictate`. */
describe('chèn chữ nghe được', () => {
  it('khoảng trắng: thêm khi dính chữ, bỏ khi đã có / đầu ô; không thêm trước dấu câu', () => {
    expect(joinVoice('', ' Xin chào')).toBe('Xin chào');
    expect(joinVoice('Xin chào', 'các bạn')).toBe(' các bạn');
    expect(joinVoice('Xin chào ', ' các bạn')).toBe('các bạn');
    expect(joinVoice('Xin chào', ', các bạn')).toBe(', các bạn');
    expect(joinVoice('Xin chào', '')).toBe('');
  });

  it('chèn tại mỏ neo giữa câu; mỏ neo dời ra sau; đoạn nối tiếp liền mạch', () => {
    let v = { value: 'Sửa  giúp mình.', anchor: 4 };
    v = applyVoiceText(v.value, v.anchor, 'tệp index.html');
    expect(v).toEqual({ value: 'Sửa tệp index.html giúp mình.', anchor: 18 });
    v = applyVoiceText(v.value, v.anchor, ' và styles.css');
    expect(v.value).toBe('Sửa tệp index.html và styles.css giúp mình.');
    expect(applyVoiceText('abc', 99, 'd')).toEqual({ value: 'abc d', anchor: 5 });
    expect(applyVoiceText('abc', Number.NaN, 'd').value).toBe('abc d');
  });

  it('đồng hồ m:ss', () => {
    expect(voiceClock(7_400)).toBe('0:07');
    expect(voiceClock(65_000)).toBe('1:05');
    expect(voiceClock(-5)).toBe('0:00');
  });
});

describe('nút micro và tin nhắn', () => {
  const root = path.join(__dirname, '../../webview/src');
  it('nút micro chỉ hiện khi host báo có tính năng (VS Code); bấm gửi voice_toggle; chữ chèn qua applyVoiceText', () => {
    const composer = fs.readFileSync(path.join(root, 'components/composer/Composer.tsx'), 'utf8');
    const voice = fs.readFileSync(path.join(root, 'components/composer/Voice.tsx'), 'utf8');
    expect(composer).toContain('{voice?.available && <VoiceButton voice={voice} />}');
    expect(composer).toContain('applyVoiceText(ta.value');
    expect(voice).toContain("post({ type: 'voice_toggle' })");
    expect(voice).toContain("post({ type: 'voice_stop' })");
  });

  it('chuỗi giao diện có đủ hai ngôn ngữ', () => {
    const i18n = fs.readFileSync(path.join(root, 'i18n.ts'), 'utf8');
    for (const k of ['voice.start', 'voice.stop', 'voice.starting', 'voice.listening', 'voice.listeningBrowser', 'voice.stopping', 'voice.error', 'voice.stopBtn', 'voice.openPage', 'voice.dismiss']) {
      expect(i18n.split(`'${k}':`).length - 1, k).toBe(2);
    }
  });

  it('VS Code: lệnh «Nói để nhập» + phím Ctrl+Alt+V khi khung chat đang được chọn', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8')) as { contributes: { commands: { command: string }[]; keybindings: { command: string; key: string; when?: string }[] } };
    expect(pkg.contributes.commands.some((c) => c.command === 'locaithAgent.voice')).toBe(true);
    expect(pkg.contributes.keybindings.find((k) => k.command === 'locaithAgent.voice')).toMatchObject({ key: 'ctrl+alt+v', when: 'focusedView == locaithAgent.chatView' });
  });
});

describe('locaith dictate', () => {
  it('nhận --file / --seconds; dùng với lệnh khác thì báo lỗi', () => {
    const a = parseArgs(['dictate', '--file', 'a.wav', '--seconds', '20'], 'C:/w');
    expect(a.command).toBe('dictate');
    expect(a.file?.replace(/\\/g, '/')).toMatch(/\/a\.wav$/);
    expect(a.seconds).toBe(20);
    expect(parseArgs(['dictate', '--seconds', '900']).seconds).toBe(300);
    expect(() => parseArgs(['--file', 'a.wav'])).toThrow(UsageError);
    expect(() => parseArgs(['dictate', '--seconds', '0'])).toThrow(/≥ 1/);
  });
});
