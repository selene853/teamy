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
  const connected = state.source.kind === 'github';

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
      onSaved(await api.useDemo());
      onToast('Disconnected. Using demo data.');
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
            Connected to <strong>{state.source.label}</strong>. Issues and pull requests are read as work items and
            checked on every inspection. Teamy only reads from GitHub. It never changes anything there.
          </p>
          <div className="button-row">
            <button className="ghost" disabled={working} onClick={() => void disconnect()}>
              Disconnect and use demo data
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
