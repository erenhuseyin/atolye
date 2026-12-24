import { describe, expect, it } from 'vitest';
import { stationFor } from '../src/web/game/station.js';

describe('stationFor', () => {
  it('returns null when status is not active or activity is idle', () => {
    expect(stationFor({ status: 'today', activity: 'waiting_user' })).toBeNull();
    expect(stationFor({ status: 'idle', activity: 'writing' })).toBeNull();
    expect(stationFor({ status: 'stored', activity: 'reading' })).toBeNull();
    expect(stationFor({ status: 'active', activity: 'idle' })).toBeNull();
  });

  it('sends writing to own machine in sewing pose', () => {
    expect(stationFor({ status: 'active', activity: 'writing' })).toEqual({
      station: 'machine',
      pose: 'sewing',
      handUp: false,
      bubble: null,
    });
  });

  it('keeps machinists at their own machine sewing while reading, thinking, and delegating', () => {
    for (const activity of ['reading', 'thinking', 'delegating'] as const) {
      expect(stationFor({ status: 'active', activity })).toEqual({
        station: 'machine',
        pose: 'sewing',
        handUp: false,
        bubble: null,
      });
    }
  });

  it('keeps orchestrator main at middle table standing while reading, thinking, and delegating', () => {
    for (const activity of ['reading', 'thinking', 'delegating'] as const) {
      expect(stationFor({ status: 'active', activity, isOrchestratorMain: true })).toEqual({
        station: 'middle',
        pose: 'standing',
        handUp: false,
        bubble: null,
      });
    }
  });

  it('routes running Bash commands to qc, trim, iron, or own machine', () => {
    // QC (inspecting)
    for (const cmd of ['npm test', 'npx VITEST run', 'jest --watch', 'npx tsc --noEmit', 'npm run TypeCheck']) {
      expect(stationFor({ status: 'active', activity: 'running', lastCommand: cmd })).toEqual({
        station: 'qc',
        pose: 'inspecting',
        handUp: false,
        bubble: null,
      });
    }

    // Trim (trimming)
    for (const cmd of ['npm run lint', 'npx ESLint src/', 'prettier --write .', 'cargo format']) {
      expect(stationFor({ status: 'active', activity: 'running', lastCommand: cmd })).toEqual({
        station: 'trim',
        pose: 'trimming',
        handUp: false,
        bubble: null,
      });
    }

    // Iron (ironing)
    for (const cmd of ['git commit -m "feat"', 'GIT PUSH origin main', 'npm run build', 'eas submit --platform ios']) {
      expect(stationFor({ status: 'active', activity: 'running', lastCommand: cmd })).toEqual({
        station: 'iron',
        pose: 'ironing',
        handUp: false,
        bubble: null,
      });
    }

    // Other commands or missing command -> own machine sewing
    expect(stationFor({ status: 'active', activity: 'running', lastCommand: 'ls -la' })).toEqual({
      station: 'machine',
      pose: 'sewing',
      handUp: false,
      bubble: null,
    });
    expect(stationFor({ status: 'active', activity: 'running' })).toEqual({
      station: 'machine',
      pose: 'sewing',
      handUp: false,
      bubble: null,
    });
  });

  it('keeps waiting_approval at previous station with hand-up and alert bubble', () => {
    expect(
      stationFor({
        status: 'active',
        activity: 'waiting_approval',
        previous: { station: 'qc', pose: 'inspecting' },
      }),
    ).toEqual({
      station: 'qc',
      pose: 'inspecting',
      handUp: true,
      bubble: 'waiting_approval',
    });

    // Fallback when no previous station is known
    expect(stationFor({ status: 'active', activity: 'waiting_approval' })).toEqual({
      station: 'machine',
      pose: 'seated',
      handUp: true,
      bubble: 'waiting_approval',
    });
  });

  it('places waiting_user at own machine seated with dots bubble', () => {
    expect(stationFor({ status: 'active', activity: 'waiting_user' })).toEqual({
      station: 'machine',
      pose: 'seated',
      handUp: false,
      bubble: 'waiting_user',
    });
  });

  it('uses middle table as home for orchestration main session including waiting_user', () => {
    expect(
      stationFor({
        status: 'active',
        activity: 'waiting_user',
        isOrchestratorMain: true,
      }),
    ).toEqual({
      station: 'middle',
      pose: 'standing',
      handUp: false,
      bubble: 'waiting_user',
    });

    expect(
      stationFor({
        status: 'active',
        activity: 'writing',
        isOrchestratorMain: true,
      }),
    ).toEqual({
      station: 'middle',
      pose: 'standing',
      handUp: false,
      bubble: null,
    });
  });
});
