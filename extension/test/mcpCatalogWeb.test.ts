import { describe, expect, it } from 'vitest';
import { catalogEntry, describeServer, localConfig } from '../src/core/mcp/catalog';

/** (0.7.43) Bảy mục MCP để dựng website (đã kiểm 22/12/2026: gói npm còn sống; địa chỉ từ xa trả serverInfo khi initialize, không cần đăng nhập). */
describe('kho MCP: mục dựng website', () => {
  it('shadcn/ui, Magic UI, MUI, Next.js DevTools chạy bằng npx đúng lệnh trong tài liệu chính thức', () => {
    expect(localConfig(catalogEntry('shadcn')!, undefined, '/home/u')).toEqual({ command: 'npx', args: ['-y', 'shadcn@latest', 'mcp'] });
    expect(localConfig(catalogEntry('magic-ui')!, undefined, '/home/u')).toEqual({ command: 'npx', args: ['-y', '@magicuidesign/mcp@latest'] });
    expect(localConfig(catalogEntry('mui')!, undefined, '/home/u')).toEqual({ command: 'npx', args: ['-y', '@mui/mcp@latest'] });
    expect(localConfig(catalogEntry('next-devtools')!, undefined, '/home/u')).toEqual({ command: 'npx', args: ['-y', 'next-devtools-mcp@latest'] });
    for (const id of ['shadcn', 'magic-ui', 'mui']) expect(catalogEntry(id)?.category, id).toBe('design');
    expect(catalogEntry('next-devtools')?.category).toBe('dev');
  });

  it('tài liệu Astro, Svelte, Nuxt: máy chủ từ xa không cần đăng nhập', () => {
    expect(catalogEntry('astro-docs')).toMatchObject({ transport: 'http', url: 'https://mcp.docs.astro.build/mcp', auth: 'none', category: 'docs' });
    expect(catalogEntry('svelte')).toMatchObject({ transport: 'http', url: 'https://mcp.svelte.dev/mcp', auth: 'none', category: 'docs' });
    expect(catalogEntry('nuxt')).toMatchObject({ transport: 'http', url: 'https://nuxt.com/mcp', auth: 'none', category: 'docs' });
  });

  it('cấu hình có sẵn của người dùng được nhận ra đúng mục', () => {
    expect(describeServer({ url: 'https://mcp.svelte.dev/mcp/' }).catalogId).toBe('svelte');
    expect(describeServer({ url: 'https://mcp.docs.astro.build/mcp' }).catalogId).toBe('astro-docs');
  });
});
