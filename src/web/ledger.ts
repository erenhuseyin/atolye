import type { DayProject, DaySummary } from '../shared/types.js';

const VISIBLE_COMMITS = 6;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} dk`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)} sa` : `${Math.floor(minutes / 60)} sa ${rest} dk`;
}

/** `2026-12-24` moved by whole days, without time zone surprises. */
export function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function longDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    weekday: 'long',
  });
}

/** Short facts of a project, only the ones that are not zero. */
export function projectFacts(p: DayProject): string {
  const facts = [formatDuration(p.minutes), `${p.sessions.length} oturum`];
  if (p.neonRuns > 0) facts.push(`${p.neonRuns} Neon işi`);
  if (p.helpers > 0) facts.push(`${p.helpers} alt ajan`);
  return facts.join(' · ');
}

const DEMO_DAY = (date: string): DaySummary => ({
  date,
  isToday: true,
  totals: { projects: 2, sessions: 3, minutes: 255, commits: 3, neonRuns: 4, helpers: 2 },
  projects: [
    {
      name: 'kaban-dikim',
      path: '/demo/kaban-dikim',
      minutes: 200,
      neonRuns: 4,
      helpers: 2,
      commits: [
        { at: `${date}T09:20:00Z`, text: 'Kaban kalıbı: yaka ve kapüşon ayrıldı' },
        { at: `${date}T12:05:00Z`, text: 'Astar kesimi tamam' },
      ],
      sessions: [
        { id: 'd1', title: 'Kışlık kaban siparişi', prompts: 14, minutes: 180 },
        { id: 'd2', title: 'Fermuar denemesi', prompts: 3, minutes: 20, waitingApproval: true },
      ],
    },
    {
      name: 'paltoluk-utu',
      path: '/demo/paltoluk-utu',
      minutes: 55,
      neonRuns: 0,
      helpers: 0,
      commits: [{ at: `${date}T14:40:00Z`, text: 'Ütü ısısı kumaşa göre ayarlanıyor' }],
      sessions: [{ id: 'd3', title: 'Ütü ayarları', prompts: 6, minutes: 55 }],
    },
  ],
});

/** The orchestrator's notebook: one page per day with what was worked on and what was finished. */
export class Ledger {
  private opened = false;
  /** null: today, as the collector sees it */
  private date: string | null = null;
  private request = 0;
  private returnFocus: Element | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly demo: boolean,
  ) {
    root.addEventListener('pointerdown', (event) => {
      if (event.target === root) this.close();
    });
  }

  isOpen(): boolean {
    return this.opened;
  }

  toggle(): void {
    if (this.opened) this.close();
    else this.open();
  }

  open(): void {
    if (this.opened) return;
    this.opened = true;
    this.date = null;
    this.returnFocus = document.activeElement;
    this.root.classList.remove('hidden');
    void this.load();
  }

  close(): void {
    this.opened = false;
    this.request++;
    this.root.classList.add('hidden');
    this.root.replaceChildren();
    if (this.returnFocus instanceof HTMLElement) this.returnFocus.focus();
  }

  private async load(): Promise<void> {
    const request = ++this.request;
    // Reading a new day can take a moment; a page already shown stays until then
    if (!this.root.firstChild) this.renderPage(null, [el('p', 'ledger-note', 'Defter açılıyor…')]);
    try {
      const summary = this.demo ? DEMO_DAY(this.date ?? '2026-12-24') : await this.fetchDay();
      if (request === this.request) this.renderPage(summary, this.renderDay(summary));
    } catch {
      if (request === this.request) {
        this.renderPage(null, [el('p', 'ledger-note', 'Defter okunamadı. Atölye çalışıyor mu?')]);
      }
    }
  }

  private async fetchDay(): Promise<DaySummary> {
    const res = await fetch(`/api/day${this.date ? `?date=${this.date}` : ''}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(String(res.status));
    return (await res.json()) as DaySummary;
  }

  private go(date: string | null): void {
    this.date = date;
    void this.load();
  }

  private renderPage(summary: DaySummary | null, body: HTMLElement[]): void {
    const page = el('section', 'ledger-page');
    page.setAttribute('role', 'dialog');
    page.setAttribute('aria-label', 'Gün sonu defteri');
    page.tabIndex = -1;

    const head = el('header', 'ledger-head');
    const button = (label: string, title: string, onClick: () => void, disabled = false) => {
      const b = el('button', 'ledger-nav', label);
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.disabled = disabled;
      b.addEventListener('click', onClick);
      return b;
    };
    const title = el('h2', 'ledger-title', summary ? longDate(summary.date) : 'Gün sonu defteri');
    if (summary && !this.demo) {
      head.append(
        button('‹', 'Önceki gün', () => this.go(shiftDate(summary.date, -1))),
        title,
        button('›', 'Sonraki gün', () => this.go(shiftDate(summary.date, 1)), summary.isToday),
      );
    } else {
      head.append(title);
    }
    head.append(button('×', 'Kapat (Esc)', () => this.close()));

    const content = el('div', 'ledger-body');
    content.append(...body);
    page.append(head, content);
    this.root.replaceChildren(page);
    page.focus({ preventScroll: true });
  }

  private renderDay(s: DaySummary): HTMLElement[] {
    if (s.projects.length === 0) {
      return [el('p', 'ledger-note', s.isToday ? 'Bugün henüz iş yok.' : 'O gün iş yok.')];
    }
    const totals = el('dl', 'ledger-totals');
    const facts: Array<[number | string, string]> = [
      [formatDuration(s.totals.minutes), 'çalışma'],
      [s.totals.projects, 'proje'],
      [s.totals.sessions, 'oturum'],
      [s.totals.commits, 'commit'],
      [s.totals.neonRuns, 'Neon işi'],
    ];
    for (const [value, label] of facts) {
      const item = el('div');
      item.append(el('dt', undefined, label), el('dd', undefined, String(value)));
      totals.append(item);
    }

    const out: HTMLElement[] = [totals];
    const waiting = s.isToday
      ? s.projects.flatMap((p) => p.sessions.filter((x) => x.waitingApproval).map((x) => `${p.name}: ${x.title}`))
      : [];
    if (waiting.length > 0) {
      const box = el('div', 'ledger-waiting');
      box.append(el('h3', undefined, 'Onayını bekliyor'));
      for (const text of waiting) box.append(el('p', undefined, text));
      out.push(box);
    }
    for (const p of s.projects) out.push(this.renderProject(p));
    return out;
  }

  private renderProject(p: DayProject): HTMLElement {
    const box = el('article', 'ledger-project');
    const head = el('div', 'ledger-project-head');
    head.append(el('h3', undefined, p.name), el('span', undefined, projectFacts(p)));
    box.append(head);

    if (p.commits.length > 0) {
      const list = el('ul', 'ledger-commits');
      const add = (from: number, to: number): void => {
        for (const c of p.commits.slice(from, to)) {
          const li = el('li');
          const time = new Date(c.at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
          li.append(el('time', undefined, time), el('span', undefined, c.text));
          list.append(li);
        }
      };
      add(0, VISIBLE_COMMITS);
      box.append(list);
      const hidden = p.commits.length - VISIBLE_COMMITS;
      if (hidden > 0) {
        const more = el('button', 'ledger-more', `${hidden} commit daha`);
        more.type = 'button';
        more.addEventListener('click', () => {
          add(VISIBLE_COMMITS, p.commits.length);
          more.remove();
        });
        box.append(more);
      }
    } else {
      // Nothing was committed: the session titles say what it was about
      const list = el('ul', 'ledger-talks');
      for (const x of p.sessions) list.append(el('li', undefined, x.title));
      box.append(list);
    }
    return box;
  }
}
