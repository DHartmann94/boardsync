import { Injectable, Injector, inject, runInInjectionContext } from '@angular/core';
import { DocumentReference, Firestore, collection, collectionData, doc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from '@angular/fire/firestore';
import { AbstractControl, FormControl, FormGroup, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import { Observable, map } from 'rxjs';

import type { CreateProjectPayload, ProjectInterface } from '../models/project';
import { DateService } from './date';
import { TaskService } from './task';

export interface ProjectFormValue {
  title: string;
  description: string;
  memberIds: string[];
  dueDate: Date | null;
}

export type ProjectForm = FormGroup<{
  title: FormControl<string>;
  description: FormControl<string>;
  memberIds: FormControl<string[]>;
  dueDate: FormControl<Date | null>;
}>;

export type ProjectRuleViolation =
  | 'memberHasOpenTasks'
  | 'tasksDueAfterProjectEnd'
  | 'projectHasOpenTasks';

/**
 * Kennzeichnet eine Projektänderung, die mit bestehenden Aufgaben in Konflikt steht.
 * @class
 */
export class ProjectRuleError extends Error {
  /**
   * @param code Die verletzte Regel.
   * @param userIds Betroffene Benutzer (nur bei `memberHasOpenTasks`).
   */
  constructor(
    readonly code: ProjectRuleViolation,
    readonly userIds: string[] = [],
  ) {
    super(code);
  }
}

/** Firestore erlaubt maximal 500 Operationen pro Batch. */
const FIRESTORE_BATCH_LIMIT = 500;

const dateNotInPastValidator: ValidatorFn = (
  control: AbstractControl<Date | null>,
): ValidationErrors | null => {
  const date = control.value;
  if (!date || Number.isNaN(date.getTime())) {
    return null;
  }

  const selectedDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return selectedDate < today ? { pastDate: true } : null;
};

const nonWhitespaceValidator: ValidatorFn = (control): ValidationErrors | null =>
  typeof control.value === 'string' && control.value.trim() ? null : { required: true };

/**
 * Teilt ein Array in Teilstücke mit maximal `size` Elementen.
 * @param items Die aufzuteilenden Elemente.
 * @param size Die maximale Größe eines Teilstücks.
 * @returns Die Teilstücke in ursprünglicher Reihenfolge.
 */
function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Verwaltet Projekte und deren Kommunikation mit Firestore.
 * @class
 */
@Injectable({ providedIn: 'root' })
export class ProjectService {
  private readonly firestore = inject(Firestore);
  private readonly injector = inject(Injector);
  private readonly dateService = inject(DateService);
  private readonly taskService = inject(TaskService);

  /**
   * Erstellt und initialisiert ein neues reaktives Formular für Projekte
   * inklusive Validierungen für Titel, Mitglieder und Fälligkeitsdatum.
   * @param value Optionale Startwerte zur Vorbefüllung des Formulars.
   * @returns Das konfigurierte ProjectForm-Objekt.
   */
  createProjectForm(value: Partial<ProjectFormValue> = {}): ProjectForm {
    return new FormGroup({
      title: new FormControl(value.title ?? '', {
        nonNullable: true,
        validators: [nonWhitespaceValidator, Validators.maxLength(50)],
      }),
      description: new FormControl(value.description ?? '', { nonNullable: true }),
      memberIds: new FormControl(value.memberIds ?? [], { nonNullable: true }),
      dueDate: new FormControl<Date | null>(value.dueDate ?? null, {
        validators: [Validators.required, dateNotInPastValidator],
      }),
    });
  }

  /**
   * Liefert alle Projekte, in denen der Benutzer Mitglied ist, als Live-Datenstrom.
   * @param userId Die ID des Benutzers.
   * @returns Ein Observable mit der aktuellen Projektliste.
   */
  getProjectsForUser(userId: string): Observable<ProjectInterface[]> {
    return runInInjectionContext(this.injector, () => {
      const projectsQuery = query(
        collection(this.firestore, 'projects'),
        where('memberIds', 'array-contains', userId),
      );
      return collectionData(projectsQuery, { idField: 'id' }).pipe(
        map((projects) => projects as ProjectInterface[]),
      );
    });
  }

  /**
   * Speichert ein neues Projekt asynchron in der Firestore-Datenbank
   * und fügt Server-Timestamps für Erstellung und Aktualisierung hinzu.
   * @param value Die Formulardaten des Projekts.
   * @param ownerId Die ID des Benutzers, der das Projekt erstellt.
   * @returns Ein Promise, das bei Abschluss aufgelöst wird.
   */
  async createProject(value: ProjectFormValue, ownerId: string): Promise<void> {
    const payload = this.toPayload(value, ownerId);

    await runInInjectionContext(this.injector, () => {
      const projectRef = doc(collection(this.firestore, 'projects'));
      return setDoc(projectRef, {
        id: projectRef.id,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  }

  /**
   * Aktualisiert ein bestehendes Projekt, nachdem geprüft wurde, dass die Änderung
   * nicht mit bestehenden Aufgaben kollidiert.
   * @param project Das zu aktualisierende Projekt.
   * @param value Die neuen Formulardaten.
   * @returns Ein Promise mit dem aktualisierten Projekt.
   * @throws {ProjectRuleError} Wenn entfernte Mitglieder offene Aufgaben haben
   * oder Aufgaben nach dem neuen Projektende fällig sind.
   */
  async updateProject(project: ProjectInterface, value: ProjectFormValue): Promise<ProjectInterface> {
    const payload = this.toPayload(value, project.ownerId, project.completed);
    await this.assertUpdateKeepsTasksValid(project, payload);

    await runInInjectionContext(this.injector, () =>
      updateDoc(doc(this.firestore, 'projects', project.id), {
        ...payload,
        updatedAt: serverTimestamp(),
      }),
    );
    return { ...project, ...payload, updatedAt: new Date() };
  }

  /**
   * Markiert ein Projekt als abgeschlossen oder öffnet es wieder.
   * @param project Das betroffene Projekt.
   * @param completed Der neue Abschlussstatus.
   * @returns Ein Promise mit dem aktualisierten Projekt.
   * @throws {ProjectRuleError} Wenn das Projekt abgeschlossen werden soll, aber noch offene Aufgaben hat.
   */
  async setProjectCompleted(project: ProjectInterface, completed: boolean): Promise<ProjectInterface> {
    if (completed && (await this.taskService.hasUnfinishedTasks(project.id))) {
      throw new ProjectRuleError('projectHasOpenTasks');
    }

    await runInInjectionContext(this.injector, () =>
      updateDoc(doc(this.firestore, 'projects', project.id), {
        completed,
        updatedAt: serverTimestamp(),
      }),
    );
    return { ...project, completed, updatedAt: new Date() };
  }

  /**
   * Löscht alle Aufgaben des Projekts und anschließend das Projekt selbst per Batch-Write.
   * Bis 499 Aufgaben geschieht das atomar. Bei mehr Aufgaben werden die vorderen Batches
   * parallel gelöscht; das Projekt steht immer im letzten Batch, der erst danach ausgeführt
   * wird. So bleibt das Projekt bei einem Abbruch erhalten und das Löschen kann wiederholt werden.
   * @param projectId Die eindeutige ID des zu löschenden Projekts.
   * @returns Ein Promise, das bei Abschluss aufgelöst wird.
   */
  async deleteProject(projectId: string): Promise<void> {
    const taskRefs = await this.getTaskRefs(projectId);
    const projectRef = doc(this.firestore, 'projects', projectId);

    const batches = chunk([...taskRefs, projectRef], FIRESTORE_BATCH_LIMIT);
    const batchWithProject = batches.pop() ?? [];

    await Promise.all(batches.map((refs) => this.deleteInBatch(refs)));
    await this.deleteInBatch(batchWithProject);
  }

  /**
   * Stellt sicher, dass ein Projekt-Update keine bestehenden Aufgaben ungültig macht.
   * @param project Das Projekt vor der Änderung.
   * @param payload Die neuen Projektdaten.
   * @throws {ProjectRuleError} Bei einem Konflikt mit bestehenden Aufgaben.
   */
  private async assertUpdateKeepsTasksValid(
    project: ProjectInterface,
    payload: CreateProjectPayload,
  ): Promise<void> {
    const removedMemberIds = project.memberIds.filter((id) => !payload.memberIds.includes(id));
    const blockedMembers = await this.taskService.getUnfinishedTaskAssignees(
      project.id,
      removedMemberIds,
    );
    if (blockedMembers.size > 0) {
      throw new ProjectRuleError('memberHasOpenTasks', [...blockedMembers]);
    }

    const newDueDate = this.dateService.parseDate(payload.dueDate);
    const oldDueDate = this.dateService.parseDate(project.dueDate);
    const dueDateMovedEarlier = newDueDate < oldDueDate;
    if (dueDateMovedEarlier && (await this.taskService.hasTasksDueAfter(project.id, newDueDate))) {
      throw new ProjectRuleError('tasksDueAfterProjectEnd');
    }
  }

  /**
   * Lädt die Dokumentreferenzen aller Aufgaben eines Projekts.
   * @param projectId Die ID des Projekts.
   * @returns Ein Promise mit den Referenzen.
   */
  private async getTaskRefs(projectId: string): Promise<DocumentReference[]> {
    const snapshot = await runInInjectionContext(this.injector, () =>
      getDocs(query(collection(this.firestore, 'tasks'), where('projectId', '==', projectId))),
    );
    return snapshot.docs.map((task) => task.ref);
  }

  /**
   * Löscht die übergebenen Dokumente atomar in einem einzigen Batch.
   * @param refs Die zu löschenden Dokumente (maximal {@link FIRESTORE_BATCH_LIMIT}).
   * @returns Ein Promise, das nach dem Commit aufgelöst wird.
   */
  private deleteInBatch(refs: DocumentReference[]): Promise<void> {
    return runInInjectionContext(this.injector, () => {
      const batch = writeBatch(this.firestore);
      refs.forEach((ref) => batch.delete(ref));
      return batch.commit();
    });
  }

  /**
   * Konvertiert die Rohdaten des Formulars in ein valides Payload-Objekt
   * für die Datenbankoperationen, inklusive Bereinigung von Leerzeichen und Mitgliedern.
   * @param value Die Formulardaten des Projekts.
   * @param ownerId Die ID des Projektbesitzers.
   * @param completed Der Abschlussstatus des Projekts.
   * @returns Das aufbereitete CreateProjectPayload-Objekt.
   */
  private toPayload(
    value: ProjectFormValue,
    ownerId: string,
    completed = false,
  ): CreateProjectPayload {
    if (!value.dueDate) {
      throw new Error('A project due date is required.');
    }

    return {
      title: value.title.trim(),
      description: value.description.trim(),
      ownerId,
      memberIds: [...new Set([...value.memberIds, ownerId])],
      dueDate: this.dateService.toDateOnly(value.dueDate),
      completed,
    };
  }
}
