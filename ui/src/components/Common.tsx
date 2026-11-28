import type { ReactNode } from 'react';
import type { InboxItem } from '../model';

export function Badge({ tag }: { tag: InboxItem['tag'] | 'info' }) {
  const label = tag === 'coop' ? 'COOP' : tag.toUpperCase();
  return <span className={`badge badge-${tag}`}>{label}</span>;
}

export function Card({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      <header className="card-head">
        <h3>{title}</h3>
        {action}
      </header>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function StatCard({ label, value, tone }: { label: string; value: number; tone: 'red' | 'amber' | 'blue' | 'plain' }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className={`stat-value tone-${tone}`}>{value}</span>
    </div>
  );
}
