import React, { useMemo, useState } from 'react';
import { Check, Copy, EyeOff } from 'lucide-react';
import { parseRichMessage, type RichTextNode } from '../../utils/richTextParser';
import { detectUrls } from '../../utils/linkUtils';

function openLink(url: string) {
  const normalized = url.startsWith('http') ? url : 'https://' + url;
  window.dispatchEvent(new CustomEvent('sparkle:open-link', { detail: { url: normalized } }));
}

function PlainTextWithLinks({ text }: { text: string }) {
  const urls = detectUrls(text);
  if (urls.length === 0) {
    return (
      <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
        {text}
      </span>
    );
  }

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  urls.forEach((u, idx) => {
    if (u.start > cursor) {
      parts.push(
        <span key={`t-${idx}`} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
          {text.slice(cursor, u.start)}
        </span>
      );
    }
    if (u.safe) {
      parts.push(
        <span
          key={`l-${idx}`}
          role="link"
          tabIndex={0}
          onClick={(e) => {
            e.stopPropagation();
            openLink(u.url);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') openLink(u.url);
          }}
          style={{ color: '#ff1493', textDecoration: 'underline', cursor: 'pointer', wordBreak: 'break-all' }}
        >
          {u.url}
        </span>
      );
    } else {
      parts.push(
        <span key={`l-${idx}`} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
          {u.url}
        </span>
      );
    }
    cursor = u.end;
  });
  if (cursor < text.length) {
    parts.push(
      <span key="t-end" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
        {text.slice(cursor)}
      </span>
    );
  }

  return <>{parts}</>;
}

function SpoilerSpan({ children }: { children: React.ReactNode }) {
  const [revealed, setRevealed] = useState(false);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setRevealed((r) => !r);
      }}
      title={revealed ? 'Tap to hide spoiler' : 'Tap to reveal spoiler'}
      className={
        revealed
          ? 'inline rounded px-1 py-0.5 bg-zinc-200/80 dark:bg-white/10 text-inherit transition-colors cursor-pointer'
          : 'inline-flex items-center gap-1 rounded px-1.5 py-0.5 bg-zinc-300/85 dark:bg-white/15 text-transparent select-none blur-[3px] hover:bg-zinc-300 dark:hover:bg-white/20 transition-all cursor-pointer relative'
      }
      aria-label={revealed ? 'Spoiler revealed, tap to hide' : 'Spoiler hidden, tap to reveal'}
    >
      {!revealed && <EyeOff size={11} className="text-zinc-700 dark:text-white/70 shrink-0 blur-0" />}
      <span>{children}</span>
    </button>
  );
}

function CodeBlockSection({ language, text }: { language?: string; text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="my-1.5 rounded-xl bg-zinc-100 dark:bg-[#0b0b12]/90 border border-zinc-300/80 dark:border-white/10 overflow-hidden max-w-full text-left"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between px-2.5 py-1 bg-zinc-200/75 dark:bg-white/[0.04] border-b border-zinc-300/70 dark:border-white/10 text-[10px] text-zinc-700 dark:text-white/55">
        <span className="font-mono uppercase tracking-wider">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-zinc-700 hover:text-zinc-950 dark:text-white/70 dark:hover:text-white transition-colors font-medium"
          aria-label="Copy code"
        >
          {copied ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
          <span>{copied ? 'Copied' : 'Copy Code'}</span>
        </button>
      </div>
      <pre className="p-2.5 text-[12.5px] font-mono leading-relaxed text-zinc-900 dark:text-zinc-100 overflow-x-auto whitespace-pre max-w-full no-scrollbar">
        <code>{text}</code>
      </pre>
    </div>
  );
}

function renderNodes(nodes: RichTextNode[], keyPrefix = 'n'): React.ReactNode[] {
  return nodes.map((node, idx) => {
    const k = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'TEXT':
        return <PlainTextWithLinks key={k} text={node.text} />;
      case 'BOLD':
        return (
          <strong key={k} className="font-bold">
            {renderNodes(node.children, k)}
          </strong>
        );
      case 'ITALIC':
        return (
          <em key={k} className="italic">
            {renderNodes(node.children, k)}
          </em>
        );
      case 'STRIKETHROUGH':
        return (
          <del key={k} className="line-through opacity-80">
            {renderNodes(node.children, k)}
          </del>
        );
      case 'MONOSPACE':
        return (
          <span key={k} className="font-mono text-[13px] tracking-tight">
            {node.text}
          </span>
        );
      case 'INLINE_CODE':
        return (
          <code
            key={k}
            className="font-mono text-[12.5px] px-1.5 py-0.5 mx-0.5 rounded bg-zinc-900/10 dark:bg-black/35 border border-zinc-300/70 dark:border-white/10 text-pink-700 dark:text-pink-200 break-words"
          >
            {node.text}
          </code>
        );
      case 'CODE_BLOCK':
        return <CodeBlockSection key={k} language={node.language} text={node.text} />;
      case 'BLOCKQUOTE':
        return (
          <blockquote
            key={k}
            className="border-l-2 border-[#ff1493]/75 pl-2.5 my-1 text-zinc-700 dark:text-white/85"
          >
            {renderNodes(node.children, k)}
          </blockquote>
        );
      case 'SPOILER':
        return <SpoilerSpan key={k}>{renderNodes(node.children, k)}</SpoilerSpan>;
      case 'BULLETED_LIST':
        return (
          <ul key={k} className="list-disc pl-5 my-1 space-y-0.5 text-left">
            {node.items.map((itemNodes, iIdx) => (
              <li key={`${k}-li-${iIdx}`}>{renderNodes(itemNodes, `${k}-li-${iIdx}`)}</li>
            ))}
          </ul>
        );
      case 'NUMBERED_LIST':
        return (
          <ol key={k} className="list-decimal pl-5 my-1 space-y-0.5 text-left">
            {node.items.map((item, iIdx) => (
              <li key={`${k}-ol-${iIdx}`} value={item.number}>
                {renderNodes(item.children, `${k}-ol-${iIdx}`)}
              </li>
            ))}
          </ol>
        );
      default:
        return null;
    }
  });
}

export const RichTextRenderer: React.FC<{ text: string; className?: string }> = React.memo(
  ({ text, className = '' }) => {
    const doc = useMemo(() => parseRichMessage(text), [text]);
    if (!text) return null;

    return (
      <div
        className={className}
        style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'anywhere' }}
      >
        {renderNodes(doc.nodes)}
      </div>
    );
  }
);
