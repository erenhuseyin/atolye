import type {
  Activity,
  HelperSnapshot,
  ProjectSnapshot,
  SessionSnapshot,
  Status,
  WorkshopSnapshot,
} from '../shared/types.js';
import { formatRelativeTime, subscribeWorkshopStream } from './data.js';

const appEl = document.getElementById('app') as HTMLElement;
const connEl = document.getElementById('conn-status') as HTMLElement;
const updatedEl = document.getElementById('updated-at') as HTMLElement;

let latestSnapshot: WorkshopSnapshot | null = null;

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

function renderActivityBadge(activity: Activity): HTMLElement {
  const text = activity === 'waiting_approval' ? '! waiting_approval' : activity;
  return el('span', `activity ${activity}`, text);
}

function renderHelper(helper: HelperSnapshot, nowMs: number): HTMLElement {
  const row = el('div', 'helper-row');
  const main = el('div', 'helper-main');
  main.append(
    el('span', `badge kind-${helper.kind}`, helper.kind),
    el('span', undefined, helper.label),
  );

  const meta = el('div', 'session-meta');
  meta.append(renderActivityBadge(helper.activity));
  if (helper.lastTool) {
    meta.append(el('span', 'muted', helper.lastTool));
  }
  meta.append(el('span', 'muted', formatRelativeTime(helper.lastActivity, nowMs)));

  row.append(main, meta);
  return row;
}

function renderSession(session: SessionSnapshot, nowMs: number): HTMLElement {
  const box = el('div', 'session');
  const row = el('div', 'session-row');

  const main = el('div', 'session-main');
  main.append(el('span', 'session-title', session.title));
  if (session.worktree) {
    main.append(el('span', 'badge worktree', `wt:${session.worktree}`));
  }
  if (session.model) {
    main.append(el('span', 'muted', session.model));
  }

  const meta = el('div', 'session-meta');
  meta.append(renderActivityBadge(session.activity));
  if (session.lastTool) {
    meta.append(el('span', 'muted', session.lastTool));
  }
  meta.append(el('span', 'muted', formatRelativeTime(session.lastActivity, nowMs)));

  row.append(main, meta);
  box.append(row);

  if (session.helpers.length > 0) {
    const helpersEl = el('div', 'helpers');
    for (const helper of session.helpers) {
      helpersEl.append(renderHelper(helper, nowMs));
    }
    box.append(helpersEl);
  }

  return box;
}

function renderProjectCard(project: ProjectSnapshot, nowMs: number): HTMLElement {
  const card = el('article', `card status-${project.status}`);

  const header = el('div', 'card-header');
  const titleWrap = el('div', 'project-title');
  titleWrap.append(
    el('span', 'project-name', project.displayName),
    el('span', `badge status-${project.status}`, project.status),
  );
  if (project.orchestration) {
    titleWrap.append(el('span', 'badge orchestration', 'orchestration'));
  }

  header.append(titleWrap, el('span', 'muted', formatRelativeTime(project.lastActivity, nowMs)));
  card.append(header);

  const sessionsEl = el('div', 'sessions');
  for (const session of project.sessions) {
    sessionsEl.append(renderSession(session, nowMs));
  }
  card.append(sessionsEl);

  return card;
}

function renderSnapshot(snapshot: WorkshopSnapshot): void {
  const nowMs = Date.now();
  updatedEl.textContent = `updated ${new Date(snapshot.generatedAt).toLocaleTimeString()}`;

  const grouped: Record<Status, ProjectSnapshot[]> = {
    active: [],
    today: [],
    idle: [],
    stored: [],
  };

  for (const project of snapshot.projects) {
    grouped[project.status].push(project);
  }

  const existingDetails = appEl.querySelector<HTMLDetailsElement>('details.stored-details');
  const wasStoredOpen = existingDetails?.open ?? false;

  appEl.replaceChildren();

  if (snapshot.projects.length === 0) {
    appEl.append(el('p', 'muted', 'No recent sessions found.'));
    return;
  }

  const visibleStatuses: Status[] = ['active', 'today', 'idle'];
  for (const status of visibleStatuses) {
    const list = grouped[status];
    if (list.length === 0) continue;

    const section = el('section', 'group-section');
    section.append(el('h2', 'group-heading', `${status} (${list.length})`));

    const cards = el('div', 'cards');
    for (const project of list) {
      cards.append(renderProjectCard(project, nowMs));
    }
    section.append(cards);
    appEl.append(section);
  }

  if (grouped.stored.length > 0) {
    const details = el('details', 'stored-details');
    details.open = wasStoredOpen;
    details.append(el('summary', undefined, `stored (${grouped.stored.length})`));

    const cards = el('div', 'cards');
    for (const project of grouped.stored) {
      cards.append(renderProjectCard(project, nowMs));
    }
    details.append(cards);
    appEl.append(details);
  }
}

subscribeWorkshopStream({
  onStatus(status) {
    if (status === 'connected') {
      connEl.textContent = 'connected';
      connEl.className = 'conn connected';
    } else if (status === 'error') {
      connEl.textContent = 'reconnecting...';
      connEl.className = 'conn error';
    } else {
      connEl.textContent = 'connecting...';
      connEl.className = 'conn connecting';
    }
  },
  onSnapshot(snapshot) {
    latestSnapshot = snapshot;
    renderSnapshot(snapshot);
  },
});

window.setInterval(() => {
  if (latestSnapshot) {
    renderSnapshot(latestSnapshot);
  }
}, 15_000);
