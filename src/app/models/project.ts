import type { Timestamp } from '@angular/fire/firestore';

/**
 * Beschreibt ein Projekt mit Mitgliedern und Metadaten.
 * @interface
 */
export interface ProjectInterface {
  id: string;
  title: string;
  description: string;
  ownerId: string;
  memberIds: string[];
  createdAt: Date | Timestamp;
  updatedAt: Date | Timestamp;
  /** Calendar date in YYYY-MM-DD format; Date/Timestamp are accepted for legacy records. */
  dueDate: Date | Timestamp | string;
  completed: boolean;
}

/**
 * Projektdaten, die beim Erstellen gespeichert werden.
 * @typedef {Object} CreateProjectPayload
 */
export type CreateProjectPayload = Omit<
  ProjectInterface,
  'id' | 'createdAt' | 'updatedAt' | 'dueDate'
> & { dueDate: string };