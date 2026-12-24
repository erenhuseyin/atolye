export type Status = 'active' | 'today' | 'idle' | 'stored';

export type Activity =
  | 'reading'
  | 'writing'
  | 'running'
  | 'delegating'
  | 'waiting_approval'
  | 'waiting_user'
  | 'thinking'
  | 'idle';

export interface HelperSnapshot {
  id: string;
  kind: 'subagent' | 'neon';
  label: string;
  status: Status;
  activity: Activity;
  lastTool?: string;
  lastCommand?: string;
  lastActivity: string;
}

export interface SessionSnapshot {
  id: string;
  title: string;
  model?: string;
  worktree?: string;
  status: Status;
  activity: Activity;
  ended?: boolean;
  lastTool?: string;
  lastCommand?: string;
  lastActivity: string;
  helpers: HelperSnapshot[];
}

export interface ProjectSnapshot {
  name: string;
  displayName: string;
  path: string;
  status: Status;
  lastActivity: string;
  orchestration?: boolean;
  sessions: SessionSnapshot[];
}

export interface WorkshopSnapshot {
  generatedAt: string;
  projects: ProjectSnapshot[];
}

export interface DayCommit {
  at: string;
  text: string;
}

export interface DaySession {
  id: string;
  title: string;
  prompts: number;
  minutes: number;
  waitingApproval?: boolean;
}

export interface DayProject {
  name: string;
  path: string;
  minutes: number;
  neonRuns: number;
  helpers: number;
  commits: DayCommit[];
  sessions: DaySession[];
}

/** One local calendar day, for the end-of-day ledger. */
export interface DaySummary {
  date: string;
  isToday: boolean;
  totals: {
    projects: number;
    sessions: number;
    minutes: number;
    commits: number;
    neonRuns: number;
    helpers: number;
  };
  projects: DayProject[];
}
