import { Injectable } from '@angular/core';
import { Timestamp } from '@angular/fire/firestore';

/**
 * Stellt Hilfsfunktionen für Datumswerte und Firestore-Zeitstempel bereit.
 * @class
 */
@Injectable({
  providedIn: 'root',
})
export class DateService {

  // Browser time zone
  userLocale = navigator.language;

  /**
   * Konvertiert verschiedene Datumsformate in ein JavaScript-Date-Objekt.
   * 
   * Unterstützt Firestore-Timestamps, Datumsstrings, Zahlen und Date-Objekte.
   * Datumsstrings im Format YYYY-MM-DD werden als lokaler Kalendertag interpretiert.
   * 
   * @param value Der zu konvertierende Wert (Timestamp, String, Number oder Date).
   * @returns Das konvertierte Date-Objekt oder das aktuelle Datum als Fallback.
   */
  parseDate(value: Date | string | number | Timestamp | null | undefined): Date {
    if (value instanceof Timestamp) return value.toDate();
    if (typeof value === 'string') {
      const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      if (dateOnlyMatch) {
        const [, year, month, day] = dateOnlyMatch;
        const date = new Date(0);
        date.setFullYear(Number(year), Number(month) - 1, Number(day));
        date.setHours(0, 0, 0, 0);

        if (
          date.getFullYear() !== Number(year) ||
          date.getMonth() !== Number(month) - 1 ||
          date.getDate() !== Number(day)
        ) {
          return new Date(Number.NaN);
        }

        return date;
      }
      return new Date(value);
    }
    if (typeof value === 'number') return new Date(value);
    if (value instanceof Date) return value;
    return new Date();
  }

  /**
   * Wandelt ein lokales Datepicker-Datum in ein zeitzonenunabhängiges Kalenderdatum um.
   */
  toDateOnly(value: Date): string {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new TypeError('A valid date is required.');
    }

    const year = String(value.getFullYear()).padStart(4, '0');
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /**
   * Konvertiert einen optionalen Datumswert, ohne bei fehlendem Wert ein Datum einzusetzen.
   * @param value Der zu konvertierende Wert oder null/undefined.
   * @returns Das konvertierte Datum oder null.
   */
  parseOptionalDate(value: Date | string | number | Timestamp | null | undefined): Date | null {
    return value == null ? null : this.parseDate(value);
  }
}
