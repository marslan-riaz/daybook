import { describe, expect, it } from 'vitest';
import { shortUrl } from './NotesText';

describe('shortUrl', () => {
  it('shows the address without the long query', () => {
    expect(shortUrl('https://www.example.com/servicehub?id=standard_ticket&sys_id=06fb')).toBe('example.com/servicehub…');
    expect(shortUrl('https://example.com/')).toBe('example.com');
    expect(shortUrl('https://example.com/a/very/long/path/that/keeps/going/and/going')).toHaveLength(39);
  });
});
