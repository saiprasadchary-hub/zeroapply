import React, { useMemo, useState } from 'react';
import { Check, Copy, Terminal } from 'lucide-react';

interface ChatSegment {
  kind: 'text' | 'code';
  content: string;
  lang?: string;
}

/**
 * Safely copies text to the clipboard with a legacy execCommand fallback
 * for older Android WebView builds.
 */
export async function copyTextSafely(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Splits markdown into prose and fenced code segments. Supports still-streaming
 * unclosed code fences so code renders inside its dark code card immediately.
 */
function splitMarkdownSegments(raw: string): ChatSegment[] {
  if (!raw) return [];
  const segments: ChatSegment[] = [];
  const fenceRegex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)(?:```|$)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(raw)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ kind: 'text', content: raw.slice(lastIdx, match.index) });
    }
    const lang = (match[1] || 'code').trim().toUpperCase();
    const codeBody = match[2].replace(/\n$/, '');
    segments.push({ kind: 'code', lang, content: codeBody });
    lastIdx = fenceRegex.lastIndex;
  }

  if (lastIdx < raw.length) {
    segments.push({ kind: 'text', content: raw.slice(lastIdx) });
  }
  return segments;
}

/** Renders inline **bold** and `code` spans safely without innerHTML. */
function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={i}
          className="mx-0.5 rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[11.5px] font-medium text-cyan-900"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return (
        <strong key={i} className="font-semibold text-slate-950">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

/** Lightweight syntax token highlighter for dark code cards (XSS-safe React spans). */
function highlightCodeLine(line: string): React.ReactNode[] {
  const tokenRe =
    /(\/\/.*$|#.*$|<!--[\s\S]*?-->|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|<\/?[a-zA-Z0-9-]+|\b(?:const|let|var|function|return|if|else|for|while|import|export|from|class|def|async|await|try|catch|true|false|null|undefined|None|True|False)\b|\b\d+(?:\.\d+)?\b)/g;
  const out: React.ReactNode[] = [];
  let idx = 0;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(line)) !== null) {
    if (m.index > idx) {
      out.push(<React.Fragment key={`t-${idx}`}>{line.slice(idx, m.index)}</React.Fragment>);
    }
    const tok = m[0];
    let cls = 'text-slate-100';
    if (tok.startsWith('//') || tok.startsWith('#') || tok.startsWith('<!--')) {
      cls = 'text-slate-400 italic';
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) {
      cls = 'text-emerald-300';
    } else if (tok.startsWith('<')) {
      cls = 'text-cyan-300';
    } else if (/^\d/.test(tok)) {
      cls = 'text-amber-300';
    } else {
      cls = 'text-violet-300 font-medium';
    }
    out.push(
      <span key={`k-${m.index}`} className={cls}>
        {tok}
      </span>
    );
    idx = tokenRe.lastIndex;
  }

  if (idx < line.length) {
    out.push(<React.Fragment key={`end-${idx}`}>{line.slice(idx)}</React.Fragment>);
  }
  return out.length > 0 ? out : [<React.Fragment key="empty">{'\u200B'}</React.Fragment>];
}

const CodeCard: React.FC<{
  lang: string;
  code: string;
  onCopyToast?: (msg: string) => void;
}> = ({ lang, code, onCopyToast }) => {
  const [copied, setCopied] = useState(false);

  const lines = useMemo(() => code.split('\n'), [code]);

  const handleCopy = async () => {
    const ok = await copyTextSafely(code);
    if (ok) {
      setCopied(true);
      onCopyToast?.(`${lang || 'Code'} copied to clipboard`);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-slate-700/80 bg-[#0B1120] shadow-md">
      <div className="flex items-center justify-between border-b border-slate-800 bg-[#131C31] px-3 py-1.5">
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-wider text-cyan-300">
          <Terminal size={12} className="text-cyan-400" />
          {lang || 'CODE'}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition-colors cursor-pointer ${
            copied
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
              : 'bg-slate-800/90 text-slate-200 hover:bg-slate-700 border border-slate-700'
          }`}
          aria-label={`Copy ${lang} code`}
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[11.5px] leading-[1.55] text-slate-100 select-text">
        <code>
          {lines.map((line, i) => (
            <div key={i} className="whitespace-pre">
              {highlightCodeLine(line)}
            </div>
          ))}
        </code>
      </pre>
    </div>
  );
};

export const ChatMessageContent: React.FC<{
  text: string;
  isStreaming?: boolean;
  onCopyToast?: (msg: string) => void;
}> = ({ text, isStreaming = false, onCopyToast }) => {
  const segments = useMemo(() => splitMarkdownSegments(text), [text]);

  return (
    <div className="select-text space-y-1.5 text-[13px] leading-relaxed text-slate-900">
      {segments.map((seg, idx) => {
        if (seg.kind === 'code') {
          return (
            <CodeCard
              key={`code-${idx}`}
              lang={seg.lang || 'CODE'}
              code={seg.content}
              onCopyToast={onCopyToast}
            />
          );
        }

        const lines = seg.content.split('\n');
        return (
          <div key={`txt-${idx}`} className="space-y-1">
            {lines.map((rawLine, li) => {
              const trimmed = rawLine.trim();
              if (!trimmed) {
                return <div key={li} className="h-1" />;
              }
              if (/^#{1,3}\s+/.test(trimmed)) {
                const headingText = trimmed.replace(/^#{1,3}\s+/, '');
                return (
                  <p key={li} className="pt-1 text-[13.5px] font-bold text-slate-950">
                    {renderInlineMarkdown(headingText)}
                  </p>
                );
              }
              if (/^[-*•]\s+/.test(trimmed)) {
                const body = trimmed.replace(/^[-*•]\s+/, '');
                return (
                  <div key={li} className="flex items-start gap-2 pl-1">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-600" />
                    <span className="flex-1 break-words">{renderInlineMarkdown(body)}</span>
                  </div>
                );
              }
              const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
              if (numMatch) {
                return (
                  <div key={li} className="flex items-start gap-1.5 pl-0.5">
                    <span className="shrink-0 font-mono text-[12px] font-bold text-cyan-800">
                      {numMatch[1]}
                    </span>
                    <span className="flex-1 break-words">{renderInlineMarkdown(numMatch[2])}</span>
                  </div>
                );
              }
              return (
                <p key={li} className="break-words">
                  {renderInlineMarkdown(rawLine)}
                </p>
              );
            })}
          </div>
        );
      })}
      {isStreaming && (
        <span
          aria-hidden="true"
          className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-xs bg-cyan-600 align-middle"
        />
      )}
    </div>
  );
};
