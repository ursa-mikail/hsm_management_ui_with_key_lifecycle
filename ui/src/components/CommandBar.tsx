import { useState } from 'react';
import { Terminal, Copy, Check } from 'lucide-react';

interface Props {
  command: string;
}

export function CommandBar({ command }: Props) {
  const [copied, setCopied] = useState(false);

  function copy() {
    navigator.clipboard.writeText(command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="cmdbar">
      <div className="cmdbar-label">
        <Terminal size={12} />
        <span>gRPC CLI</span>
      </div>
      <pre className="cmdbar-cmd">{command}</pre>
      <button className="cmdbar-copy" onClick={copy} title="Copy to clipboard">
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>

      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
  .cmdbar {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 16px;
    background: #050a10;
    border-top: 1px solid #1a2e44;
    flex-shrink: 0;
    min-height: 44px;
  }
  .cmdbar-label {
    display: flex; align-items: center; gap: 5px;
    font-size: 10px; font-family: var(--mono);
    color: var(--accent); text-transform: uppercase;
    letter-spacing: 0.08em; white-space: nowrap; flex-shrink: 0;
  }
  .cmdbar-cmd {
    flex: 1; font-family: var(--mono); font-size: 11px;
    color: #7aadcc; white-space: pre; overflow: hidden;
    text-overflow: ellipsis; margin: 0;
    line-height: 1.5;
  }
  .cmdbar-copy {
    flex-shrink: 0; padding: 4px 8px; border-radius: 4px;
    border: 1px solid #1a2e44; background: transparent;
    color: var(--text-dim); cursor: pointer; transition: all 0.15s;
    display: flex; align-items: center;
  }
  .cmdbar-copy:hover { border-color: var(--accent); color: var(--accent); }
`;
