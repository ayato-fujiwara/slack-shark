import { describe, expect, it } from 'vitest';
import changelog from '../../CHANGELOG.ja.md?raw';
import { readReleaseNotes, releases } from '../lib/releaseNotes';
import { APP_RELEASE_URL, APP_VERSION_TAG } from '../lib/version';

describe('Japanese release notes', () => {
  it('keeps every translation and links to the same GitHub release tag', () => {
    const tags = changelog.split(/^## /m).slice(1).map(entry => entry.split(/\s/)[0]);
    expect(tags).toEqual(expect.arrayContaining(['v0.3.0', 'v0.2.0', 'v0.1.0']));
    expect(new Set(tags).size).toBe(tags.length);
    for (const tag of tags) {
      const entry = releases.find(release => release.tag === tag)!;
      expect(entry.url).toBe(`https://github.com/ayato-fujiwara/slack-shark/releases/tag/${tag}`);
      expect(entry.date).toMatch(/^\d{4}年\d{1,2}月\d{1,2}日$/);
      expect(entry.sections.length).toBeGreaterThan(0);
      for (const section of entry.sections) {
        expect(section.title).toBeTruthy();
        expect(section.items.length).toBeGreaterThan(0);
        expect(section.items).not.toContain('');
      }
    }
    expect(releases[0].tag).toBe(APP_VERSION_TAG);
  });

  it('keeps the current tag and original link even if only an older translation exists', () => {
    const [current, older] = readReleaseNotes(changelog.slice(changelog.indexOf('## v0.1.0')));
    expect(current).toMatchObject({ tag: APP_VERSION_TAG, url: APP_RELEASE_URL, sections: [] });
    expect(older.tag).toBe('v0.1.0');
  });
});
