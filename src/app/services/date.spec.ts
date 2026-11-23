import { TestBed } from '@angular/core/testing';

import { DateService } from './date';

describe('Date', () => {
  let service: DateService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(DateService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should return null for missing optional dates', () => {
    expect(service.parseOptionalDate(null)).toBeNull();
    expect(service.parseOptionalDate(undefined)).toBeNull();
  });

  it('should parse a provided optional date', () => {
    const date = new Date('2026-01-15T12:00:00.000Z');

    expect(service.parseOptionalDate(date)).toBe(date);
    expect(service.parseOptionalDate(date.toISOString())).toEqual(date);
  });

  it('should round-trip a calendar date without interpreting it as UTC', () => {
    const selectedDate = new Date(2026, 10, 23);
    const storedDate = service.toDateOnly(selectedDate);
    const parsedDate = service.parseDate(storedDate);

    expect(storedDate).toBe('2026-11-23');
    expect(parsedDate.getFullYear()).toBe(2026);
    expect(parsedDate.getMonth()).toBe(10);
    expect(parsedDate.getDate()).toBe(23);
  });

  it('should reject invalid calendar dates', () => {
    expect(Number.isNaN(service.parseDate('2026-02-30').getTime())).toBe(true);
  });
});
