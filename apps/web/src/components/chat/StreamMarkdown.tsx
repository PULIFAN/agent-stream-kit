'use client';

/**
 * Anti-flicker streaming Markdown renderer.
 *
 * While a code fence or inline code span is still open (the closing marker has
 * not arrived yet), a naive parser re-flattens the AST on every delta and the
 * whole page jumps. Before handing text to the parser we complete *a render
 * copy* of the source — the raw state buffer is never mutated — so the DOM
 * structure stays stable until the real closing marker arrives.
 */

import { memo, useMemo } from 'react';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** Append the missing closing markers to an in-flight Markdown document. */
export function completeMarkdown(source: string): string {
  let text = source;

  // 1. Unclosed fenced code block: an odd number of ``` openers.
  const lines = text.split('\n');
  let fenced = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
  }
  if (fenced) text += '\n```';

  // 2. Unclosed inline code span on the trailing line: odd number of single
  //    backticks outside fences on the last non-empty line.
  const tailIndex = lines.length - 1;
  const tail = lines[tailIndex];
  if (tail !== undefined && !fenced) {
    const singles = tail.match(/(?<!`)`(?!`)/g);
    if (singles && singles.length % 2 === 1) text += '`';
  }

  // 3. Unclosed bold markers on the trailing line (cheap heuristic, same idea).
  if (!fenced && tail !== undefined) {
    const bolds = tail.match(/\*\*/g);
    if (bolds && bolds.length % 2 === 1) text += '**';
  }

  return text;
}

export const StreamMarkdown = memo(function StreamMarkdown({ content }: { content: string }) {
  const completed = useMemo(() => completeMarkdown(content), [content]);
  return (
    <div className="prose-agent text-[15px] leading-7">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ children }) => (
            <pre className="my-3 overflow-x-auto rounded-xl bg-ink-900 p-4 text-[13px] leading-6 text-slate-100">
              {children}
            </pre>
          ),
          code: ({ className, children, ...props }) => {
            const isBlock = typeof className === 'string' && className.includes('language-');
            if (isBlock) {
              return (
                <code className={`${className} font-mono`} {...props}>
                  {children}
                </code>
              );
            }
            return (
              <code
                className="rounded-md bg-accent-soft px-1.5 py-0.5 font-mono text-[13px] text-accent"
                {...props}
              >
                {children}
              </code>
            );
          },
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full border-collapse text-sm">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-left font-semibold">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-slate-100 px-3 py-2 align-top">{children}</td>
          ),
          a: ({ children, href }) => (
            <a className="text-accent underline underline-offset-2" href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
          ul: ({ children }) => <ul className="my-2 list-disc pl-6">{children}</ul>,
          ol: ({ children }) => <ol className="my-2 list-decimal pl-6">{children}</ol>,
          blockquote: ({ children }) => (
            <blockquote className="my-3 border-l-4 border-slate-200 pl-4 text-ink-700">
              {children}
            </blockquote>
          ),
        }}
      >
        {completed}
      </ReactMarkdown>
    </div>
  );
});
