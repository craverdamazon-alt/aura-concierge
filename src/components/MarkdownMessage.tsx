"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";

interface MarkdownMessageProps {
  content: string;
  showCopy?: boolean;
}

export function MarkdownMessage({
  content,
  showCopy = true,
}: MarkdownMessageProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="group relative">
      {showCopy && (
        <button
          type="button"
          onClick={handleCopy}
          title="Copy response markdown"
          className="absolute -top-6 right-0 inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#121726] px-2 py-0.5 text-[10px] font-medium text-slate-300 opacity-75 transition hover:border-indigo-400/50 hover:text-white group-hover:opacity-100"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-300">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      )}

      <div className="space-y-2.5 text-[13px] leading-relaxed text-slate-100">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            h1: ({ children }) => (
              <h1 className="mt-3 text-base font-bold text-white first:mt-0">
                {children}
              </h1>
            ),
            h2: ({ children }) => (
              <h2 className="mt-3 text-[15px] font-semibold text-white first:mt-0">
                {children}
              </h2>
            ),
            h3: ({ children }) => (
              <h3 className="mt-2.5 text-sm font-semibold text-indigo-200 first:mt-0">
                {children}
              </h3>
            ),
            h4: ({ children }) => (
              <h4 className="mt-2 text-xs font-semibold uppercase tracking-wide text-slate-300 first:mt-0">
                {children}
              </h4>
            ),
            p: ({ children }) => (
              <p className="leading-relaxed text-slate-200">{children}</p>
            ),
            ul: ({ children }) => (
              <ul className="list-disc space-y-1 pl-5 text-slate-200">
                {children}
              </ul>
            ),
            ol: ({ children }) => (
              <ol className="list-decimal space-y-1 pl-5 text-slate-200">
                {children}
              </ol>
            ),
            li: ({ children }) => <li className="leading-relaxed">{children}</li>,
            strong: ({ children }) => (
              <strong className="font-semibold text-white">{children}</strong>
            ),
            a: ({ href, children }) => (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-indigo-300 underline decoration-indigo-400/50 underline-offset-2 transition hover:text-indigo-200 hover:decoration-indigo-300"
              >
                {children}
              </a>
            ),
            blockquote: ({ children }) => (
              <blockquote className="border-l-2 border-indigo-400/60 bg-indigo-500/10 px-3 py-1.5 text-slate-200 rounded-r-lg">
                {children}
              </blockquote>
            ),
            code: ({ className, children }) => {
              const isBlock = Boolean(className);
              if (isBlock) {
                return (
                  <code className="block overflow-x-auto rounded-lg border border-white/10 bg-black/50 p-3 font-mono text-xs text-indigo-100">
                    {children}
                  </code>
                );
              }
              return (
                <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[12px] text-indigo-200">
                  {children}
                </code>
              );
            },
            pre: ({ children }) => <pre className="my-2">{children}</pre>,
            table: ({ children }) => (
              <div className="my-2.5 overflow-x-auto rounded-xl border border-white/10 bg-black/30">
                <table className="min-w-full divide-y divide-white/10 text-left text-xs">
                  {children}
                </table>
              </div>
            ),
            thead: ({ children }) => (
              <thead className="bg-white/[0.06] text-[11px] font-semibold uppercase tracking-wider text-slate-200">
                {children}
              </thead>
            ),
            tbody: ({ children }) => (
              <tbody className="divide-y divide-white/5">{children}</tbody>
            ),
            tr: ({ children }) => (
              <tr className="transition hover:bg-white/[0.03]">{children}</tr>
            ),
            th: ({ children }) => (
              <th className="px-3 py-2 font-semibold text-white">{children}</th>
            ),
            td: ({ children }) => (
              <td className="px-3 py-2 align-top text-slate-200">{children}</td>
            ),
            hr: () => <hr className="my-3 border-white/10" />,
          }}
        >
          {content}
        </ReactMarkdown>
      </div>
    </div>
  );
}
