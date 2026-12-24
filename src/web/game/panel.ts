import type {
  Activity,
  HelperSnapshot,
  ProjectSnapshot,
  SessionSnapshot,
  Status,
  WorkshopSnapshot,
} from '../../shared/types.js';
import { formatRelativeTime } from '../data.js';

export type PanelSelection =
  | { kind: 'station'; projectPath: string }
  | { kind: 'actor'; projectPath: string; sessionId: string; helperId?: string };

const ACTIVITY_LABELS: Record<Activity, string> = {
  thinking: 'düşünüyor',
  reading: 'okuyor',
  writing: 'yazıyor',
  running: 'çalıştırıyor',
  delegating: 'iş dağıtıyor',
  waiting_approval: '! onay bekliyor',
  waiting_user: 'cevap bekliyor',
  idle: 'boşta',
};

const STATUS_LABELS: Record<Status, string> = {
  active: 'aktif',
  today: 'bugün',
  idle: 'boşta',
  stored: 'arşiv',
};

const HELPER_KIND_LABELS: Record<HelperSnapshot['kind'], string> = {
  subagent: 'alt ajan',
  neon: 'neon',
};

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

function renderActivity(activity: Activity): HTMLElement {
  return el('span', `panel-activity ${activity}`, ACTIVITY_LABELS[activity] ?? activity);
}

function renderHelperItem(helper: HelperSnapshot, nowMs: number): HTMLElement {
  const box = el('div', 'panel-helper');
  const head = el('div', 'panel-row');
  head.append(
    el('span', `panel-badge kind-${helper.kind}`, HELPER_KIND_LABELS[helper.kind] ?? helper.kind),
    el('span', 'panel-helper-label', helper.label),
  );

  const meta = el('div', 'panel-meta');
  meta.append(renderActivity(helper.activity));
  if (helper.lastTool) {
    meta.append(el('span', 'panel-muted', helper.lastTool));
  }
  meta.append(el('span', 'panel-muted', formatRelativeTime(helper.lastActivity, nowMs)));

  box.append(head, meta);
  return box;
}

function renderSessionItem(session: SessionSnapshot, nowMs: number): HTMLElement {
  const card = el('div', 'panel-session');
  const titleRow = el('div', 'panel-row');
  titleRow.append(el('span', 'panel-session-title', session.title));

  const badges = el('div', 'panel-badges');
  badges.append(el('span', `panel-badge status-${session.status}`, STATUS_LABELS[session.status] ?? session.status));
  if (session.model) {
    badges.append(el('span', 'panel-badge', session.model));
  }
  if (session.worktree) {
    badges.append(el('span', 'panel-badge worktree', `wt:${session.worktree}`));
  }

  const meta = el('div', 'panel-meta');
  meta.append(renderActivity(session.activity));
  if (session.lastTool) {
    meta.append(el('span', 'panel-muted', session.lastTool));
  }
  meta.append(el('span', 'panel-muted', formatRelativeTime(session.lastActivity, nowMs)));

  card.append(titleRow, badges, meta);

  if (session.helpers.length > 0) {
    const helpersWrap = el('div', 'panel-helpers');
    for (const helper of session.helpers) {
      helpersWrap.append(renderHelperItem(helper, nowMs));
    }
    card.append(helpersWrap);
  }

  return card;
}

export class WorkshopSidePanel {
  private readonly root: HTMLElement;
  private snapshot: WorkshopSnapshot | null = null;
  private selection: PanelSelection | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  setSnapshot(snapshot: WorkshopSnapshot): void {
    this.snapshot = snapshot;
    if (this.selection) {
      this.render();
    }
  }

  selectStation(projectPath: string): void {
    this.selection = { kind: 'station', projectPath };
    this.render();
  }

  selectActor(projectPath: string, sessionId: string, helperId?: string): void {
    this.selection = helperId
      ? { kind: 'actor', projectPath, sessionId, helperId }
      : { kind: 'actor', projectPath, sessionId };
    this.render();
  }

  close(): void {
    this.selection = null;
    this.root.classList.add('hidden');
    this.root.replaceChildren();
  }

  isOpen(): boolean {
    return this.selection !== null;
  }

  refreshTimestamps(): void {
    if (this.selection) {
      this.render();
    }
  }

  private render(): void {
    if (!this.selection || !this.snapshot) {
      this.close();
      return;
    }

    const project = this.snapshot.projects.find((p) => p.path === this.selection!.projectPath);
    if (!project) {
      this.close();
      return;
    }

    const nowMs = Date.now();
    this.root.classList.remove('hidden');
    this.root.replaceChildren();

    const header = el('div', 'panel-header');
    const titleBlock = el('div', 'panel-title-block');
    titleBlock.append(
      el('h2', 'panel-title', project.displayName),
      el('div', 'panel-path', project.path),
    );

    const closeBtn = el('button', 'panel-close', '×');
    closeBtn.type = 'button';
    closeBtn.title = 'Kapat (Esc)';
    closeBtn.addEventListener('click', () => this.close());

    header.append(titleBlock, closeBtn);
    this.root.append(header);

    const body = el('div', 'panel-body');

    if (this.selection.kind === 'station') {
      this.renderStationBody(body, project, nowMs);
    } else {
      this.renderActorBody(body, project, this.selection.sessionId, this.selection.helperId, nowMs);
    }

    this.root.append(body);
  }

  private renderStationBody(body: HTMLElement, project: ProjectSnapshot, nowMs: number): void {
    const summary = el('div', 'panel-badges');
    summary.append(el('span', `panel-badge status-${project.status}`, STATUS_LABELS[project.status] ?? project.status));
    if (project.orchestration) {
      summary.append(el('span', 'panel-badge orchestration', 'orkestrasyon'));
    }
    summary.append(el('span', 'panel-muted', formatRelativeTime(project.lastActivity, nowMs)));
    body.append(summary);

    if (project.sessions.length === 0) {
      body.append(el('p', 'panel-muted', 'Kayıtlı oturum yok.'));
      return;
    }

    const list = el('div', 'panel-list');
    for (const session of project.sessions) {
      list.append(renderSessionItem(session, nowMs));
    }
    body.append(list);
  }

  private renderActorBody(
    body: HTMLElement,
    project: ProjectSnapshot,
    sessionId: string,
    helperId: string | undefined,
    nowMs: number,
  ): void {
    const session = project.sessions.find((s) => s.id === sessionId);
    if (!session) {
      body.append(el('p', 'panel-muted', 'Oturum artık listede yok.'));
      return;
    }

    if (helperId) {
      const helper = session.helpers.find((h) => h.id === helperId);
      if (!helper) {
        body.append(el('p', 'panel-muted', 'Yardımcı artık listede yok.'));
        return;
      }
      body.append(el('div', 'panel-section-label', `Bağlı oturum: ${session.title}`));
      body.append(renderHelperItem(helper, nowMs));
      return;
    }

    body.append(el('div', 'panel-section-label', 'Ana oturum'));
    body.append(renderSessionItem(session, nowMs));
  }
}
