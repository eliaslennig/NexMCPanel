import { ReactNode, useState } from 'react';

export function CopyButton({ text, light = false }: { text: string; light?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  return (
    <button className={`copy-btn${light ? ' light' : ''}${copied ? ' done' : ''}`} onClick={copy} type="button">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
      <span className="copy-label">{copied ? 'Copied!' : 'Copy'}</span>
    </button>
  );
}

export function Term({ title, command, children }: { title: string; command: string; children?: ReactNode }) {
  return (
    <div className="term">
      <div className="term-bar">
        <span className="term-dot r"></span><span className="term-dot y"></span><span className="term-dot g"></span>
        <span className="term-title">{title}</span>
        <CopyButton text={command} />
      </div>
      {children}
    </div>
  );
}

export function PageHero({ kicker, title, sub }: { kicker: string; title: string; sub?: string }) {
  return (
    <header className="page-hero">
      <div className="wrap">
        <div className="kicker">{kicker}</div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
    </header>
  );
}
