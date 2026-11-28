import { useEffect, useRef, useState } from 'react';
import type { Actions, ChatMessage } from '../actions';
import type { InboxItem } from '../model';

interface Props {
  selected: InboxItem | null;
  messages: ChatMessage[];
  actions: Actions;
  busy: boolean;
  onClose(): void;
}

const GENERAL = ['What needs me?', 'Give me a status summary'];

export function AssistantPanel({ selected, messages, actions, busy, onClose }: Props) {
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const key = selected?.key ?? 'general';
  const kind = selected && selected.kind !== 'report' ? selected.kind : undefined;
  const id = selected && selected.kind !== 'report' ? selected.id : undefined;

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [messages.length, key]);

  const lastSuggestions = [...messages].reverse().find((m) => m.from === 'agent' && m.suggestions)?.suggestions;
  const chips = lastSuggestions ?? (selected ? ['Who is affected?', 'Why was this flagged?'] : GENERAL);

  const submit = (q: string) => {
    const v = q.trim();
    if (!v) return;
    setText('');
    void actions.ask(key, kind, id, v);
  };

  return (
    <aside className="assistant" aria-label="Teamy assistant">
      <header className="assistant-head">
        <h3>Teamy assistant</h3>
        <button className="icon" onClick={onClose} aria-label="Close assistant">
          –
        </button>
      </header>
      <p className="assistant-context">{selected ? `About: ${selected.title}` : 'About: the whole team'}</p>
      <div className="chat">
        {messages.length === 0 && (
          <div className="bubble agent">
            {selected
              ? 'Ask me about this item. I can explain why it was flagged, who is affected and what approving does.'
              : 'Ask what needs your attention, or select an item to ask about it.'}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.from}`}>
            <span>{m.text}</span>
            {m.actions && m.actions.length > 0 && (
              <span className="bubble-actions">
                {m.actions.map((a) => (
                  <button key={a.label} className="chip" disabled={busy} onClick={() => actions.notify(key, a)}>
                    {a.label}
                  </button>
                ))}
              </span>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div className="suggest">
        {chips.map((s) => (
          <button key={s} className="chip" disabled={busy} onClick={() => submit(s)}>
            {s}
          </button>
        ))}
      </div>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={selected ? 'Ask about this item' : 'Ask about the team'}
          aria-label="Message"
        />
        <button className="primary" type="submit" disabled={busy || !text.trim()}>
          Send
        </button>
      </form>
    </aside>
  );
}
