import { useEffect, useState } from 'react';
import { ApiError, api } from '../api';
import type { AgentConfig, AppState } from '../types';
import { Card } from './Common';

const MIN = 60_000;
const HOUR = 3_600_000;

interface Field {
  key: keyof AgentConfig;
  label: string;
  help: string;
  unit: 'minutes' | 'hours';
}

const FIELDS: Field[] = [
  { key: 'inspectionIntervalMs', label: 'Inspection interval', help: 'How often the agent checks the workspace (1 to 60 minutes).', unit: 'minutes' },
  { key: 'inactivityThresholdMs', label: 'Inactivity threshold', help: 'Notify a teammate with no activity for this long (at least 1 hour).', unit: 'hours' },
  { key: 'escalationThresholdMs', label: 'Escalation threshold', help: 'Escalate an unresolved conflict to the Team Lead after this long (at least 1 hour).', unit: 'hours' },
  { key: 'notifDigestIntervalMs', label: 'Digest interval', help: 'How often non-urgent notifications are batched (at least 1 minute).', unit: 'minutes' },
  { key: 'ackTimeoutMs', label: 'Acknowledgement timeout', help: 'Re-send a conflict notification if nobody acknowledges it (at least 1 minute).', unit: 'minutes' },
];

const factor = (u: Field['unit']) => (u === 'hours' ? HOUR : MIN);
const toDisplay = (f: Field, ms: number) => String(Math.round((ms / factor(f.unit)) * 100) / 100);

interface Props {
  state: AppState;
  onSaved(s: AppState): void;
  onToast(msg: string, bad?: boolean): void;
}

function GitHubCard({ state, onSaved, onToast }: Props) {
  const [repo, setRepo] = useState('');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const mine = state.sources.find((x) => x.kind === 'github');
  const connected = !!mine;

  async function connect() {
    setError(null);
    setWorking(true);
    try {
      onSaved(await api.connectGithub(repo, token));
      setToken('');
      onToast(`Connected to ${repo.trim()}. The agent is reading its issues and pull requests.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect.');
    } finally {
      setWorking(false);
    }
  }

  async function disconnect() {
    setWorking(true);
    try {
      const next = await api.disconnectSource('github');
      onSaved(next);
      onToast(next.sources.length ? 'Disconnected GitHub. The other sources keep running.' : 'Disconnected GitHub. Using demo data.');
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Could not disconnect', true);
    } finally {
      setWorking(false);
    }
  }

  return (
    <Card title="GitHub connection">
      {connected ? (
        <>
          <p>
            Connected to <strong>{mine?.label}</strong>. Issues and pull requests are read as work items and
            checked on every inspection. Teamy only reads from GitHub. It never changes anything there.
          </p>
          {mine?.error && <p className="error" role="alert">Last sync failed: {mine.error} Teamy keeps the items from the last good sync.</p>}
          <div className="button-row">
            <button className="ghost" disabled={working} onClick={() => void disconnect()}>
              Disconnect
            </button>
          </div>
        </>
      ) : (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          <p className="muted">
            Read issues and pull requests from a repository. Public repositories work without a token, with a lower
            rate limit. For a private repository, use a token that can read issues and pull requests.
            Other connected sources keep running.
          </p>
          <div className="field">
            <label htmlFor="gh-repo">Repository</label>
            <input id="gh-repo" className="wide" placeholder="owner/name" value={repo} autoComplete="off" onChange={(e) => setRepo(e.target.value)} aria-invalid={!!error} />
          </div>
          <div className="field">
            <label htmlFor="gh-token">Access token (optional)</label>
            <input id="gh-token" className="wide" type="password" value={token} autoComplete="off" onChange={(e) => setToken(e.target.value)} />
            <p className="muted">Kept in the server's memory only. It is never saved to disk or shown again.</p>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="button-row">
            <button className="primary" type="submit" disabled={working || !repo.trim()}>
              {working ? 'Connecting…' : 'Connect'}
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}

function FigmaCard({ state, onSaved, onToast }: Props) {
  const [source, setSource] = useState('');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const mine = state.sources.find((x) => x.kind === 'figma');
  const connected = !!mine;
  async function connect() {
    setError(null);
    setWorking(true);
    try {
      onSaved(await api.connectFigma(source, token));
      setToken('');
      onToast(`Connected to Figma ${source.trim()}. The agent is reading who changes which files.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect.');
    } finally {
      setWorking(false);
    }
  }
  async function disconnect() {
    setWorking(true);
    try {
      const next = await api.disconnectSource('figma');
      onSaved(next);
      onToast(next.sources.length ? 'Disconnected Figma. The other sources keep running.' : 'Disconnected Figma. Using demo data.');
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Could not disconnect', true);
    } finally {
      setWorking(false);
    }
  }
  return (
    <Card title="Figma connection">
      {connected ? (
        <>
          <p>
            Connected to Figma <strong>{mine?.label}</strong>. Each person who changed a file recently is read as a
            work item and checked on every inspection. Teamy only reads from Figma. It never changes anything there.
          </p>
          {mine?.error && <p className="error" role="alert">Last sync failed: {mine.error} Teamy keeps the items from the last good sync.</p>}
          <div className="button-row">
            <button className="ghost" disabled={working} onClick={() => void disconnect()}>
              Disconnect
            </button>
          </div>
        </>
      ) : (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          <p className="muted">
            Read the files in a Figma team or project. Teamy reads version history and the frames of open comments, never
            the design itself or the comment text. Other connected sources keep running.
          </p>
          <div className="field">
            <label htmlFor="fg-source">Team or project</label>
            <input id="fg-source" className="wide" placeholder="team/123, project/456 or a figma.com/files link" value={source} autoComplete="off" onChange={(e) => setSource(e.target.value)} aria-invalid={!!error} />
          </div>
          <div className="field">
            <label htmlFor="fg-token">Personal access token</label>
            <input id="fg-token" className="wide" type="password" value={token} autoComplete="off" onChange={(e) => setToken(e.target.value)} />
            <p className="muted">Needs read access to files, versions, comments and projects. Kept in the server's memory only.</p>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="button-row">
            <button className="primary" type="submit" disabled={working || !source.trim() || !token.trim()}>
              {working ? 'Connecting…' : 'Connect'}
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}
function GitLabCard({ state, onSaved, onToast }: Props) {
  const [project, setProject] = useState('');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const mine = state.sources.find((x) => x.kind === 'gitlab');
  const connected = !!mine;
  async function connect() {
    setError(null);
    setWorking(true);
    try {
      onSaved(await api.connectGitlab(project, token));
      setToken('');
      onToast(`Connected to ${project.trim()}. The agent is reading its issues and merge requests.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect.');
    } finally {
      setWorking(false);
    }
  }
  async function disconnect() {
    setWorking(true);
    try {
      const next = await api.disconnectSource('gitlab');
      onSaved(next);
      onToast(next.sources.length ? 'Disconnected GitLab. The other sources keep running.' : 'Disconnected GitLab. Using demo data.');
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Could not disconnect', true);
    } finally {
      setWorking(false);
    }
  }
  return (
    <Card title="GitLab connection">
      {connected ? (
        <>
          <p>
            Connected to <strong>{mine?.label}</strong>. Issues and merge requests are read as work items and
            checked on every inspection. Teamy only reads from GitLab. It never changes anything there.
          </p>
          {mine?.error && <p className="error" role="alert">Last sync failed: {mine.error} Teamy keeps the items from the last good sync.</p>}
          <div className="button-row">
            <button className="ghost" disabled={working} onClick={() => void disconnect()}>
              Disconnect
            </button>
          </div>
        </>
      ) : (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          <p className="muted">
            Read issues and merge requests from a project. Public projects work without a token, but only a token lets
            Teamy read merge request diffs. Other connected sources keep running.
          </p>
          <div className="field">
            <label htmlFor="gl-project">Project</label>
            <input id="gl-project" className="wide" placeholder="group/name or a project link" value={project} autoComplete="off" onChange={(e) => setProject(e.target.value)} aria-invalid={!!error} />
          </div>
          <div className="field">
            <label htmlFor="gl-token">Access token (optional)</label>
            <input id="gl-token" className="wide" type="password" value={token} autoComplete="off" onChange={(e) => setToken(e.target.value)} />
            <p className="muted">Needs the read_api scope. Kept in the server's memory only.</p>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="button-row">
            <button className="primary" type="submit" disabled={working || !project.trim()}>
              {working ? 'Connecting…' : 'Connect'}
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}
export function Settings({ state, onSaved, onToast }: Props) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValues(Object.fromEntries(FIELDS.map((f) => [f.key, toDisplay(f, state.config[f.key])])));
  }, [state.config]);

  const dirty = FIELDS.some((f) => values[f.key] !== toDisplay(f, state.config[f.key]));

  async function save() {
    const patch: Partial<AgentConfig> = {};
    const local: Record<string, string> = {};
    for (const f of FIELDS) {
      const n = Number(values[f.key]);
      if (!Number.isFinite(n) || values[f.key]?.trim() === '') local[f.key] = 'Enter a number.';
      else patch[f.key] = Math.round(n * factor(f.unit));
    }
    setErrors(local);
    if (Object.keys(local).length) return;
    setSaving(true);
    try {
      onSaved(await api.updateConfig(patch));
      onToast('Settings saved. They apply from the next inspection.');
    } catch (e) {
      if (e instanceof ApiError && e.invalidFields) {
        const next: Record<string, string> = {};
        for (const f of e.invalidFields) {
          const def = FIELDS.find((x) => x.key === f.field);
          const [lo, hi] = f.bounds;
          const u = def ? factor(def.unit) : 1;
          const name = def?.unit ?? 'units';
          next[f.field] = hi >= Number.MAX_SAFE_INTEGER ? `Must be at least ${lo / u} ${name}.` : `Must be between ${lo / u} and ${hi / u} ${name}.`;
        }
        setErrors(next);
      } else {
        onToast(e instanceof Error ? e.message : 'Could not save settings', true);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page narrow">
      <h2 className="page-title">Settings</h2>
      <GitHubCard state={state} onSaved={onSaved} onToast={onToast} />
      <FigmaCard state={state} onSaved={onSaved} onToast={onToast} />
      <GitLabCard state={state} onSaved={onSaved} onToast={onToast} />
      <Card title="Agent behaviour">
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {FIELDS.map((f) => (
            <div key={f.key} className="field">
              <label htmlFor={f.key}>{f.label}</label>
              <div className="field-input">
                <input
                  id={f.key}
                  inputMode="decimal"
                  value={values[f.key] ?? ''}
                  aria-invalid={!!errors[f.key]}
                  onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                />
                <span className="unit">{f.unit}</span>
              </div>
              <p className={errors[f.key] ? 'error' : 'muted'}>{errors[f.key] ?? f.help}</p>
            </div>
          ))}
          <div className="button-row">
            <button className="primary" type="submit" disabled={!dirty || saving}>
              {saving ? 'Saving…' : 'Save settings'}
            </button>
            <button
              className="ghost"
              type="button"
              disabled={!dirty}
              onClick={() => {
                setErrors({});
                setValues(Object.fromEntries(FIELDS.map((f) => [f.key, toDisplay(f, state.config[f.key])])));
              }}
            >
              Discard changes
            </button>
          </div>
        </form>
      </Card>
    </div>
  );
}
