import { afterEach, describe, expect, it, vi } from 'vitest';
import { initials } from '@/components/ui';
import { conditionLabel, formatDate, humanize, timeAgo } from './format';

describe('formatting helpers', () => {
  afterEach(() => vi.useRealTimers());

  it('humanize turns codes into words', () => {
    expect(humanize('ATRIAL_FIBRILLATION')).toBe('Atrial fibrillation');
    expect(humanize('INPATIENT')).toBe('Inpatient');
  });

  it('conditionLabel keeps medical short forms in capitals', () => {
    expect(conditionLabel('COPD')).toBe('COPD');
    expect(conditionLabel('DIABETES_T2')).toBe('Type 2 diabetes');
    expect(conditionLabel('HYPERTENSION')).toBe('Hypertension');
  });

  it('timeAgo gives short relative times', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'));
    expect(timeAgo('2026-12-03T09:59:45Z')).toBe('just now');
    expect(timeAgo('2026-12-03T09:55:00Z')).toBe('5 min ago');
    expect(timeAgo('2026-12-03T07:00:00Z')).toBe('3 h ago');
    expect(timeAgo('2026-12-02T10:00:00Z')).toBe('1 day ago');
    expect(timeAgo('2026-11-28T10:00:00Z')).toBe('5 days ago');
  });

  it('formatDate uses India time and shows a dash for missing dates', () => {
    // 20:00 UTC on 1 Dec is already 2 Dec in India (UTC+5:30).
    expect(formatDate('2026-12-01T20:00:00Z')).toContain('2 Dec');
    expect(formatDate(null)).toBe('—');
  });

  it('initials skip titles like "Dr."', () => {
    expect(initials('Dr. Meera Kapoor')).toBe('MK');
    expect(initials('Mr. Vasudeva Talwar III')).toBe('VI');
    expect(initials('Shashi')).toBe('S');
  });
});
