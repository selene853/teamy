import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import type { Actions, ChatMessage, View } from './actions';
import { AssistantPanel } from './components/AssistantPanel';
import { AuditLog } from './components/AuditLog';
import { ConflictTypes } from './components/ConflictTypes';
import { InboxView } from './components/InboxView';
import { Notifications } from './components/Notifications';
import { Overview } from './components/Overview';
import { Reports } from './components/Reports';
import { Settings } from './components/Settings';
import { Sidebar } from './components/Sidebar';
import { SummaryCards } from './components/SummaryCards';
import { TopBar } from './components/TopBar';
import { buildItems } from './model';
import type { AppState, AssistantAction } from './types';

const POLL_MS = 10_000;
const LIST_VIEWS: View[] = ['inbox', 'conflicts', 'cooperation'];
const ALL_VIEWS: View[] = ['inbox', 'overview', 'conflicts', 'cooperation', 'conflict-types', 'reports', 'notifications', 'audit', 'settings'];

/** Deep links: ?view=settings opens a view, &select=first opens its first item. */
const params = new URLSearchParams(window.location.search);
const initialView = ALL_VIEWS.find((v) => v === params.get('view')) ?? 'inbox';
const selectFirst = params.get('select') === 'first';

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>(initialView);
  const [query, setQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('teamy.sidebarCollapsed') === '1');
  const [chats, setChats] = useState<Record<string, ChatMessage[]>>({});
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; bad: boolean } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();

  const showToast = useCallback((msg: string, bad = false) => {
    setToast({ msg, bad });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4500);
  }, []);

  // Initial load and polling.
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const s = await api.state();
        if (alive) {
          setState(s);
          setLoadError(null);
        }
      } catch (e) {
        if (alive) setLoadError(e instanceof Error ? e.message : 'Could not load data');
      }
    };
    void load();
    const t = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  // Deep link: pick the first item once data has loaded.
  const deepLinked = useRef(false);
  useEffect(() => {
    if (!state || deepLinked.current || !selectFirst) return;
    deepLinked.current = true;
    const kinds = view === 'conflicts' ? ['conflict'] : view === 'cooperation' ? ['opportunity'] : ['conflict', 'opportunity', 'report'];
    const first = buildItems(state, kinds as ('conflict' | 'opportunity' | 'report')[]).find((i) => !i.done);
    if (first) setSelectedKey(first.key);
  }, [state, view]);

  const guard = useCallback(
    async (fn: () => Promise<AppState | void>, ok?: string) => {
      setBusy(true);
      try {
        const next = await fn();
        if (next) setState(next);
        if (ok) showToast(ok);
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'Something went wrong', true);
      } finally {
        setBusy(false);
      }
    },
    [showToast],
  );

  const addMessages = useCallback((key: string, ...msgs: ChatMessage[]) => {
    setChats((c) => ({ ...c, [key]: [...(c[key] ?? []), ...msgs] }));
  }, []);

  const teamLead = state?.teamLeadId ?? 'team-lead';

  const actions: Actions = useMemo(
    () => ({
      approve: (id) => guard(() => api.approve(id, teamLead), 'Approved.'),
      reject: (id) => guard(() => api.reject(id, teamLead), 'Resolution rejected.'),
      accept: (id) => guard(() => api.accept(id, teamLead), 'Opportunity accepted.'),
      dismiss: (id) => guard(() => api.dismiss(id, teamLead), 'Dismissed. It will not be suggested again.'),
      openItem: (key) => {
        setView('inbox');
        setSelectedKey(key);
      },
      ask: async (key, kind, id, text) => {
        setAssistantOpen(true);
        setSelectedKey((k) => (key !== 'general' ? key : k));
        addMessages(key, { from: 'user', text });
        setBusy(true);
        try {
          const r = await api.ask(text, { ...(kind ? { kind } : {}), ...(id ? { id } : {}) });
          addMessages(key, { from: 'agent', text: r.answer, actions: r.actions, suggestions: r.suggestions });
        } catch (e) {
          addMessages(key, { from: 'agent', text: e instanceof Error ? e.message : 'I could not answer that.' });
        } finally {
          setBusy(false);
        }
      },
      notify: async (key: string, a: AssistantAction) => {
        setBusy(true);
        try {
          setState(await api.notify(a));
          addMessages(key, { from: 'agent', text: `Sent a notification to ${a.label.replace('Notify ', '')}.` });
        } catch (e) {
          showToast(e instanceof Error ? e.message : 'Could not send the notification', true);
        } finally {
          setBusy(false);
        }
      },
    }),
    [guard, teamLead, addMessages, showToast],
  );

  if (!state) {
    return (
      <div className="splash" role="status">
        {loadError ? (
          <>
            <h2>Can't reach Teamy</h2>
            <p>{loadError}</p>
            <p className="muted">Start the API with <code>npm run server</code>, then reload.</p>
          </>
        ) : (
          <p>Loading…</p>
        )}
      </div>
    );
  }

  const allItems = buildItems(state, ['conflict', 'opportunity', 'report']);
  const selected = allItems.find((i) => i.key === selectedKey) ?? null;
  const isList = LIST_VIEWS.includes(view);
  const chatKey = selected?.key ?? 'general';

  const changeView = (v: View) => {
    setView(v);
    setSelectedKey(null);
  };

  const content = (() => {
    switch (view) {
      case 'inbox':
        return (
          <div className="stack">
            <SummaryCards state={state} />
            <InboxView
              state={state}
              title="Needs me"
              kinds={['conflict', 'opportunity', 'report']}
              query={query}
              selectedKey={selectedKey}
              onSelect={setSelectedKey}
              actions={actions}
              busy={busy}
            />
          </div>
        );
      case 'conflicts':
        return (
          <InboxView state={state} title="Conflicts" kinds={['conflict']} query={query} selectedKey={selectedKey} onSelect={setSelectedKey} actions={actions} busy={busy} />
        );
      case 'cooperation':
        return (
          <InboxView state={state} title="Cooperation" kinds={['opportunity']} query={query} selectedKey={selectedKey} onSelect={setSelectedKey} actions={actions} busy={busy} />
        );
      case 'overview':
        return <Overview state={state} actions={actions} onView={changeView} busy={busy} />;
      case 'conflict-types':
        return <ConflictTypes state={state} onView={changeView} />;
      case 'reports':
        return <Reports state={state} />;
      case 'notifications':
        return <Notifications state={state} query={query} />;
      case 'audit':
        return <AuditLog state={state} query={query} />;
      case 'settings':
        return <Settings state={state} onSaved={setState} onToast={showToast} />;
    }
  })();

  return (
    <div className={`app ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggle={() =>
          setSidebarCollapsed((c) => {
            localStorage.setItem('teamy.sidebarCollapsed', c ? '0' : '1');
            return !c;
          })
        }
        state={state}
        view={view}
        onView={changeView}
        busy={busy}
        onSimulate={() =>
          void guard(async () => {
            const r = await api.simulate();
            showToast(r.message);
            return r.state;
          })
        }
        onReset={() => {
          const demo = state.source.kind === 'demo';
          const platform = state.source.kind === 'figma' ? 'Figma' : state.source.kind === 'gitlab' ? 'GitLab' : state.source.kind === 'multi' ? 'all sources' : 'GitHub';
          if (window.confirm(demo ? 'Reset all demo data and start over?' : `Re-sync from ${platform}? Detected conflicts and approvals will be cleared.`)) {
            setChats({});
            setSelectedKey(null);
            void guard(() => api.reset(), demo ? 'Demo data reset.' : `Re-synced from ${platform}.`);
          }
        }}
      />
      <div className="shell">
        <TopBar
          state={state}
          query={query}
          onQuery={setQuery}
          busy={busy}
          onRun={() =>
            void guard(async () => {
              const r = await api.runCycle();
              return r.state;
            }, 'Inspection finished.')
          }
          onToggleAgent={() => void guard(() => (state.agent.enabled ? api.disableAgent() : api.enableAgent()))}
          assistantOpen={assistantOpen}
          onToggleAssistant={() => setAssistantOpen((o) => !o)}
        />
        {loadError && (
          <div className="banner" role="alert">
            Connection lost: {loadError} Showing the last data received.
          </div>
        )}
        {!state.agent.enabled && (
          <div className="banner info" role="status">
            The agent is paused. It will not inspect the workspace until you resume it.
          </div>
        )}
        <div className="body">
          <main className="content">{content}</main>
          {assistantOpen && (
            <AssistantPanel
              selected={isList ? selected : null}
              messages={chats[isList ? chatKey : 'general'] ?? []}
              actions={actions}
              busy={busy}
              onClose={() => setAssistantOpen(false)}
            />
          )}
        </div>
      </div>
      {toast && (
        <div className={`toast ${toast.bad ? 'bad' : ''}`} role="status">
          {toast.msg}
        </div>
      )}
    </div>
  );
}
