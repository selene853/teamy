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

import ghostRed from '../assets/ghosts/ghost-red.svg';
import ghostAmber from '../assets/ghosts/ghost-amber.svg';
import ghostBlueLeft from '../assets/ghosts/ghost-blue-left.svg';
import ghostBlueRight from '../assets/ghosts/ghost-blue-right.svg';
import ghostLavender from '../assets/ghosts/ghost-lavender.svg';
import handsOuter from '../assets/ghosts/hands-outer.svg';
import handsInner from '../assets/ghosts/hands-inner.svg';

type Tone = 'red' | 'amber' | 'blue' | 'plain';

function GhostArt({ tone }: { tone: Tone }) {
  if (tone === 'blue') {
    return (
      <div className="ghost-art ghost-art-pair" aria-hidden="true">
        <span className="ghost-box ghost-left"><img src={ghostBlueLeft} alt="" /></span>
        <span className="ghost-box ghost-right"><img src={ghostBlueRight} alt="" /></span>
        <img className="hands-outer" src={handsOuter} alt="" />
        <img className="hands-inner" src={handsInner} alt="" />
      </div>
    );
  }
  const src = tone === 'red' ? ghostRed : tone === 'amber' ? ghostAmber : ghostLavender;
  return (
    <div className="ghost-art" aria-hidden="true">
      <span className="ghost-box"><img src={src} alt="" /></span>
      {tone === 'red' ? (
        <>
          <span className="ghost-alert alert-left">!</span>
          <span className="ghost-alert alert-right">!</span>
        </>
      ) : null}
    </div>
  );
}

export function StatCard({ label, value, tone, ghost }: { label: string; value: number; tone: Tone; ghost?: boolean }) {
  if (ghost) {
    const [first, ...rest] = label.split(' ');
    return (
      <div className={`stat stat-ghost stat-ghost-${tone}`}>
        <GhostArt tone={tone} />
        <span className="stat-value">{value}</span>
        <span className="stat-label">
          {first}
          {rest.length ? <><br />{rest.join(' ')}</> : null}
        </span>
      </div>
    );
  }
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className={`stat-value tone-${tone}`}>{value}</span>
    </div>
  );
}
