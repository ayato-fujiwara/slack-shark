import changelog from '../../CHANGELOG.ja.md?raw';
import { APP_RELEASE_URL, APP_VERSION_TAG } from './version';

// The GitHub-readable file uses a version heading, date and link, then plain lists.
function parseEntry(entry: string) {
  const [header, ...groups] = entry.trim().split(/^### /m);
  const metadata = header.trim().match(/^(v[\w.-]+)\s+(.+) · \[(.+)\]\((.+)\)$/);
  if (!metadata) return null;
  const [, tag, date, linkText, url] = metadata;
  const sections = groups.map(group => {
    const [title, ...items] = group.split(/^- /m).map(part => part.trim());
    return { title, items };
  });
  return { tag, date, linkText, url, sections };
}

export function readReleaseNotes(markdown: string) {
  const translations = markdown.split(/^## /m).slice(1).map(parseEntry).filter(entry => entry !== null);
  // A release can ship before the corresponding translation is added.
  const current = translations.find(entry => entry.tag === APP_VERSION_TAG) ?? {
    tag: APP_VERSION_TAG,
    date: '',
    linkText: '英語の原文を読む',
    url: APP_RELEASE_URL,
    sections: [],
  };
  return [current, ...translations.filter(entry => entry.tag !== APP_VERSION_TAG)];
}

export const releases = readReleaseNotes(changelog);
