import { unzipSync } from 'fflate';
import { Check, ClipboardList, Copy, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ExportDialog, iconButton } from './ExportDialog';

interface ZipChecklistProps {
  blob: Blob;
  fileName: string;
  onClose: () => void;
}

type Entry = { file: string; name: string; url: string };

export function ZipChecklist({ blob, fileName, onClose }: ZipChecklistProps) {
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  useEffect(() => { setChecked([]); }, [blob]);

  return (
    <div className="zip-checklist flex shrink-0 items-center gap-2 border-b border-edge bg-primary-surface px-3 py-1 text-xs max-lg:sticky max-lg:z-30">
      <button type="button" className="inline-flex h-8 shrink-0 items-center gap-1.5 font-semibold text-primary-ink hover:underline"
        aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <ClipboardList className="size-4" />Slack登録チェックリスト
      </button>
      <span className="min-w-0 flex-1 truncate font-mono text-ink-muted" aria-live="polite" title={fileName}>{fileName}</span>
      <button type="button" className={iconButton} onClick={onClose} aria-label="チェックリストの案内を閉じる">
        <X className="size-4" />
      </button>
      {open && (
        <ChecklistDialog blob={blob} fileName={fileName} onClose={() => setOpen(false)}
          checked={checked} onToggle={name => setChecked(list => list.includes(name)
            ? list.filter(code => code !== name) : [...list, name])} />
      )}
    </div>
  );
}

function ChecklistDialog({ blob, fileName, onClose, checked, onToggle }: ZipChecklistProps & {
  checked: string[];
  onToggle: (name: string) => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState('');
  const [copyError, setCopyError] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    const items: Entry[] = [];
    // Read the finished archive so names, delays and palette match the download.
    void blob.arrayBuffer().then(bytes => {
      if (cancelled) return;
      const files = unzipSync(new Uint8Array(bytes));
      for (const [file, data] of Object.entries(files)) {
        if (!/\.(gif|png)$/i.test(file)) continue;
        const type = file.endsWith('.png') ? 'image/png' : 'image/gif';
        const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type }));
        items.push({ file, name: file.slice(0, -4), url });
      }
      if (!items.length) throw new Error();
      setEntries(items);
    }).catch(() => { if (!cancelled) setError(true); });
    return () => {
      cancelled = true;
      for (const item of items) URL.revokeObjectURL(item.url);
      window.clearTimeout(timer.current);
    };
  }, [blob]);

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      setCopyError(false);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(''), 1700);
    } catch {
      setCopyError(true);
    }
  }

  return (
    <ExportDialog title="Slack登録チェックリスト" onClose={onClose}
      tools={<span role="status" className="ml-auto tabular-nums text-primary-ink">{checked.length} / {entries.length}</span>}>
      <div className="shrink-0 border-b border-edge px-4 py-3 leading-relaxed">
        <div className="mb-1 truncate font-mono text-primary-ink">{fileName}</div>
        ZIPを解凍し、Slackの「絵文字を追加」で画像と名前を登録したらチェック。投稿用にはコロン付きの名前をコピーできます。
        {copyError && <p role="alert" className="text-danger-ink">コピーできませんでした。名前を選択してコピーしてください。</p>}
        {error && <p role="alert" className="text-danger-ink">ZIP内の画像を表示できませんでした。</p>}
      </div>
      <ul className="min-h-0 divide-y divide-edge overflow-y-auto overscroll-contain px-4">
        {entries.map(({ file, name, url }) => (
          <li key={file} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <label className="flex min-w-0 flex-1 basis-52 cursor-pointer items-center gap-3">
              <input type="checkbox" checked={checked.includes(name)} onChange={() => onToggle(name)}
                aria-label={`${name} を登録済みにする`} className="size-4 shrink-0 accent-primary-bright" />
              <img className="size-10 shrink-0 rounded-sm bg-slack-dark p-1" src={url} loading="lazy" alt="" />
              <span className="min-w-0 font-mono break-all select-text">
                <span className="text-primary-ink">:{name}:</span>
                <span className="block text-xs text-ink-muted">{file}</span>
              </span>
            </label>
            <div className="ml-auto flex gap-2">
              {[name, `:${name}:`].map((value, i) => {
                const Icon = copied === value ? Check : Copy;
                return (
                  <button key={value} type="button" aria-label={`${value} をコピー`} onClick={() => copy(value)}
                    className="inline-flex h-8 items-center gap-1 rounded-sm border border-edge-strong px-2 text-xs hover:bg-hover">
                    <Icon className="size-3" />
                    {copied === value ? 'コピー済み' : i ? ':コード:' : '登録名'}
                  </button>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </ExportDialog>
  );
}
