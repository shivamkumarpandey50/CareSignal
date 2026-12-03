import { AlertStatus, RiskTier } from '../../generated/prisma/enums';
import { type AlertDecision, type AlertTier, decideAlert, type PreviousAlert } from './alert-dedupe';

// These tests are the specification of the alert de-duplication rule (M5).
// They all fail until decideAlert is written.

const HOUR = 60 * 60 * 1000;
const COOLDOWN = 24 * HOUR;
const NOW = new Date('2026-12-03T10:00:00.000Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * HOUR);

function previous(overrides: Partial<PreviousAlert> = {}): PreviousAlert {
  return { tier: RiskTier.HIGH, status: AlertStatus.OPEN, resolvedAt: null, ...overrides };
}

const decide = (tier: AlertTier, prev: PreviousAlert | null) => decideAlert(tier, prev, NOW, COOLDOWN);

describe('decideAlert', () => {
  describe('no previous alert', () => {
    it.each<AlertTier>([RiskTier.HIGH, RiskTier.MEDIUM])('creates a %s alert', (tier) => {
      expect(decide(tier, null)).toBe('CREATE');
    });
  });

  describe('previous alert is still active', () => {
    const active = [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED, AlertStatus.SNOOZED];

    it.each(active)('skips the same tier when the previous one is %s', (status) => {
      expect(decide(RiskTier.HIGH, previous({ tier: RiskTier.HIGH, status }))).toBe('SKIP');
      expect(decide(RiskTier.MEDIUM, previous({ tier: RiskTier.MEDIUM, status }))).toBe('SKIP');
    });

    it.each(active)('escalates MEDIUM -> HIGH when the previous one is %s', (status) => {
      expect(decide(RiskTier.HIGH, previous({ tier: RiskTier.MEDIUM, status }))).toBe('ESCALATE');
    });

    it.each(active)('skips HIGH -> MEDIUM when the previous one is %s (getting better is not news)', (status) => {
      expect(decide(RiskTier.MEDIUM, previous({ tier: RiskTier.HIGH, status }))).toBe('SKIP');
    });
  });

  describe('previous alert is resolved', () => {
    it.each<[string, number, AlertDecision]>([
      ['1 hour ago', 1, 'SKIP'],
      ['23 hours ago', 23, 'SKIP'],
      ['exactly 24 hours ago', 24, 'CREATE'],
      ['3 days ago', 72, 'CREATE'],
    ])('resolved %s -> %s', (_label, hours, expected) => {
      const prev = previous({ status: AlertStatus.RESOLVED, resolvedAt: hoursAgo(hours) });
      expect(decide(RiskTier.HIGH, prev)).toBe(expected);
    });

    it('uses the cooldown it is given, not a hard-coded 24 hours', () => {
      const prev = previous({ status: AlertStatus.RESOLVED, resolvedAt: hoursAgo(2) });
      expect(decideAlert(RiskTier.HIGH, prev, NOW, 1 * HOUR)).toBe('CREATE');
      expect(decideAlert(RiskTier.HIGH, prev, NOW, 3 * HOUR)).toBe('SKIP');
    });

    it('creates a HIGH alert inside the cooldown when the resolved one was MEDIUM', () => {
      const prev = previous({ tier: RiskTier.MEDIUM, status: AlertStatus.RESOLVED, resolvedAt: hoursAgo(1) });
      expect(decide(RiskTier.HIGH, prev)).toBe('CREATE');
    });

    it('skips a MEDIUM alert inside the cooldown when the resolved one was HIGH', () => {
      const prev = previous({ tier: RiskTier.HIGH, status: AlertStatus.RESOLVED, resolvedAt: hoursAgo(1) });
      expect(decide(RiskTier.MEDIUM, prev)).toBe('SKIP');
    });

    it('treats a resolved alert without resolvedAt as resolved long ago', () => {
      expect(decide(RiskTier.HIGH, previous({ status: AlertStatus.RESOLVED, resolvedAt: null }))).toBe('CREATE');
    });
  });

  it('is pure: does not change the previous alert', () => {
    const prev = previous({ status: AlertStatus.RESOLVED, resolvedAt: hoursAgo(5) });
    const before = structuredClone(prev);
    decide(RiskTier.HIGH, prev);
    expect(prev).toEqual(before);
  });
});
