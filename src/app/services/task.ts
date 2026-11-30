import { Injectable, Injector, inject, runInInjectionContext } from '@angular/core';
import { DocumentData, Firestore, Timestamp, collection, collectionData, deleteDoc, docData, query, where, doc, updateDoc, serverTimestamp, getDocs, getDoc, setDoc } from '@angular/fire/firestore';
import { AbstractControl, FormControl, FormGroup, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import { Observable, catchError, from, map, of } from 'rxjs';
import { CreateTaskPayload, SubtaskInterface, TaskInterface } from '../models/task';
import { DateService } from './date';

export interface TaskFormValue {
  projectId: string;
  title: string;
  description: string;
  prio: string;
  categoryId: string;
  assignedToUser: string[];
  subtasks: SubtaskInterface[];
  dueDate: Date | null;
}

export type TaskForm = FormGroup<{
  projectId: FormControl<string>;
  title: FormControl<string>;
  description: FormControl<string>;
  prio: FormControl<string>;
  categoryId: FormControl<string>;
  assignedToUser: FormControl<string[]>;
  subtasks: FormControl<SubtaskInterface[]>;
  dueDate: FormControl<Date | null>;
}>;

/**
 * Kennzeichnet eine Aufgabe mit einem unzulässigen Fälligkeitsdatum für das Projekt.
 * @class
 */
export class TaskProjectDueDateError extends Error {
  constructor(readonly code: 'afterProjectEnd' | 'projectDueDateLoadFailed') {
    super(code);
  }
}

/**
 * Kennzeichnet einen Schreibversuch auf Aufgaben eines abgeschlossenen Projekts.
 * @class
 */
export class TaskProjectCompletedError extends Error {
  constructor() {
    super('projectCompleted');
  }
}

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

const DONE_STEP = 'done';

const PRIO_ICONS: Record<string, string> = {
  low: 'assets/img/icons/add-task-low.svg',
  medium: 'assets/img/icons/add-task-medium.svg',
  urgent: 'assets/img/icons/add-task-urgent.svg',
};

/**
 * Verwaltet alle Aufgaben (Tasks) und deren Kommunikation mit Firestore.
 * @class
 */
@Injectable({
  providedIn: 'root',
})
export class TaskService {
  private readonly firestore = inject(Firestore);
  private readonly injector = inject(Injector);
  private readonly dateService = inject(DateService);

  /**
   * Erstellt ein neues Angular Reactive Form für eine Aufgabe (Task) mit entsprechenden Validatoren.
   * @param value Optionaler Initialwert oder Teilwerte für das Task-Formular.
   * @returns Ein konfiguriertes `TaskForm`-Formularobjekt.
   */
  createTaskForm(
    value: Partial<TaskFormValue> = {},
    options: { allowPastDueDate?: boolean } = {},
  ): TaskForm {
    const form = new FormGroup({
      projectId: new FormControl(value.projectId ?? '', {
        nonNullable: true,
        validators: [Validators.required],
      }),
      title: new FormControl(value.title ?? '', {
        nonNullable: true,
        validators: [nonWhitespaceValidator, Validators.maxLength(50)],
      }),
      description: new FormControl(value.description ?? '', { nonNullable: true }),
      prio: new FormControl(value.prio ?? 'medium', {
        nonNullable: true,
        validators: [Validators.required],
      }),
      categoryId: new FormControl(value.categoryId ?? '', { nonNullable: true }),
      assignedToUser: new FormControl(value.assignedToUser ?? [], { nonNullable: true }),
      subtasks: new FormControl(value.subtasks ?? [], { nonNullable: true }),
      dueDate: new FormControl<Date | null>(value.dueDate ?? null, {
        validators: options.allowPastDueDate
          ? [Validators.required]
          : [Validators.required, dateNotInPastValidator],
        asyncValidators: [(control) => this.validateProjectDueDate(control)],
      }),
    });
    form.controls.projectId.valueChanges.subscribe(() => {
      form.controls.dueDate.updateValueAndValidity();
    });
    form.controls.dueDate.updateValueAndValidity({ emitEvent: false });
    return form;
  }

  /**
   * Erstellt eine neue Aufgabe in Firestore mit Standardwerten ('todo', Zeitstempel) nach Validierung des Fälligkeitsdatums.
   * @param value Die Formulardaten der zu erstellenden Aufgabe.
   * @returns Ein Promise, das bei erfolgreichem Speichern aufgelöst wird.
   * @throws {TaskProjectCompletedError} Wenn das Projekt abgeschlossen ist.
   * @throws {TaskProjectDueDateError} Wenn das Fälligkeitsdatum nach dem Projektende liegt.
   */
  async createTask(value: TaskFormValue): Promise<void> {
    const payload = this.toPayload(value);
    await this.assertTaskWritable(value);

    await runInInjectionContext(this.injector, () => {
      const taskRef = doc(collection(this.firestore, 'tasks'));
      return setDoc(taskRef, {
        id: taskRef.id,
        ...payload,
        step: 'todo',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  }

  /**
   * Aktualisiert eine bestehende Aufgabe in Firestore mit neuen Werten und setzt den Aktualisierungszeitstempel.
   * @param taskId Die eindeutige ID der zu aktualisierenden Aufgabe.
   * @param value Die neuen Formulardaten für die Aufgabe.
   * @returns Ein Promise, das bei erfolgreichem Update aufgelöst wird.
   * @throws {TaskProjectCompletedError} Wenn das Projekt abgeschlossen ist.
   * @throws {TaskProjectDueDateError} Wenn das Fälligkeitsdatum nach dem Projektende liegt.
   */
  async updateTask(taskId: string, value: TaskFormValue): Promise<void> {
    const payload = this.toPayload(value);
    await this.assertTaskWritable(value);

    await runInInjectionContext(this.injector, () =>
      updateDoc(doc(this.firestore, 'tasks', taskId), {
        ...payload,
        updatedAt: serverTimestamp(),
      }),
    );
  }

  /*------ Firestore ------*/
  /**
   * Ruft alle Aufgaben für ein bestimmtes Projekt als Live-Datenstrom (Observable) ab.
   * @param projectId Die ID des Projekts, dessen Aufgaben geladen werden sollen.
   * @returns Ein Observable, das ein Array von Aufgaben (`TaskInterface[]`) liefert.
   */
  getTasksForProject(projectId: string): Observable<TaskInterface[]> {
    return runInInjectionContext(this.injector, () => {
      const tasksRef = collection(this.firestore, 'tasks');
      const q = query(tasksRef, where('projectId', '==', projectId));

      return collectionData(q, { idField: 'id' }).pipe(
        map((res) => res as TaskInterface[]),
        catchError((error) => {
          console.error('ERROR loading tasks in TaskService:', error);
          return of([] as TaskInterface[]);
        })
      );
    });
  }

  /**
   * Ermittelt alle Benutzer, die noch Aufgaben zugewiesen haben, die in einem Projekt noch nicht abgeschlossen sind.
   * @param projectId Die ID des Projekts.
   * @param userIds Liste der zu prüfenden Benutzer-IDs.
   * @returns Ein Promise, das eine Menge (`Set<string>`) der beteiligten offenen Benutzer-IDs enthält.
   */
  async getUnfinishedTaskAssignees(projectId: string, userIds: string[]): Promise<Set<string>> {
    if (userIds.length === 0) {
      return new Set();
    }

    const userIdSet = new Set(userIds);
    const tasks = await this.getTasksForProjectOnce(projectId);
    return new Set(
      tasks
        .filter((task) => !this.isDone(task))
        .flatMap((task) => task.assignedToUser)
        .filter((userId) => userIdSet.has(userId)),
    );
  }

  /**
   * Prüft, ob ein Projekt noch Aufgaben enthält, die nicht erledigt sind.
   * @param projectId Die ID des Projekts.
   * @returns Ein Promise mit `true`, wenn mindestens eine Aufgabe offen ist.
   */
  async hasUnfinishedTasks(projectId: string): Promise<boolean> {
    const tasks = await this.getTasksForProjectOnce(projectId);
    return tasks.some((task) => !this.isDone(task));
  }

  /**
   * Prüft, ob ein Projekt Aufgaben enthält, deren Fälligkeitsdatum nach dem angegebenen Tag liegt.
   * @param projectId Die ID des Projekts.
   * @param date Der Stichtag (z. B. ein neues Projektende).
   * @returns Ein Promise mit `true`, wenn mindestens eine Aufgabe später fällig ist.
   */
  async hasTasksDueAfter(projectId: string, date: Date): Promise<boolean> {
    const tasks = await this.getTasksForProjectOnce(projectId);
    return tasks.some((task) =>
      this.isAfterCalendarDay(this.dateService.parseDate(task.dueDate), date),
    );
  }

  /**
   * Ein einzelner Task als Live-Stream, null wenn nicht gefunden oder Fehler
   * @param taskId Die ID der gesuchten Aufgabe.
   * @returns Ein Observable mit der Aufgabe (`TaskInterface`) oder `null`, falls nicht gefunden oder ein Fehler auftrat.
   */
  getTaskById(taskId: string): Observable<TaskInterface | null> {
    return runInInjectionContext(this.injector, () => {
      const taskRef = doc(this.firestore, 'tasks', taskId);

      return docData(taskRef, { idField: 'id' }).pipe(
        map((res) => (res ? (res as TaskInterface) : null)),
        catchError((error) => {
          console.error('ERROR loading task in TaskService:', error);
          return of(null);
        })
      );
    });
  }

  /**
   * Verschiebt eine Aufgabe in eine andere Board-Spalte (z. B. „inProgress“ oder „done“).
   * @param task Die zu verschiebende Aufgabe.
   * @param newStep Der neue Status bzw. Schritt der Aufgabe.
   * @returns Ein Promise, das bei erfolgreicher Aktualisierung aufgelöst wird.
   * @throws {TaskProjectCompletedError} Wenn das Projekt abgeschlossen ist.
   */
  async updateTaskStep(task: TaskInterface, newStep: string): Promise<void> {
    await this.assertProjectOpen(task.projectId);

    await runInInjectionContext(this.injector, () => {
      const taskRef = doc(this.firestore, 'tasks', task.id);
      return updateDoc(taskRef, {
        step: newStep,
        updatedAt: serverTimestamp(),
      });
    });
  }

  /**
   * Löscht eine Aufgabe unwiderruflich aus Firestore.
   * Beim Löschen eines ganzen Projekts wird diese Methode nicht verwendet,
   * daher werden die Aufgaben dort auch bei abgeschlossenen Projekten mitgelöscht.
   * @param task Die zu löschende Aufgabe.
   * @returns Ein Promise, das nach dem Löschen aufgelöst wird.
   * @throws {TaskProjectCompletedError} Wenn das Projekt abgeschlossen ist.
   */
  async deleteTask(task: TaskInterface): Promise<void> {
    await this.assertProjectOpen(task.projectId);

    await runInInjectionContext(this.injector, () => {
      const taskRef = doc(this.firestore, 'tasks', task.id);
      return deleteDoc(taskRef);
    });
  }

  /*------ Helper ------*/
  /**
   * Gibt den Dateipfad zum passenden Prioritäts-Icon basierend auf dem Prioritätswert zurück.
   * @param prio Die Priorität als String ('low', 'medium', 'urgent').
   * @returns Der Pfad zur SVG-Icon-Datei.
   */
  getPrioIcon(prio: string): string {
    return PRIO_ICONS[prio] ?? PRIO_ICONS['medium'];
  }

  // Firestore liefert Timestamps, das Interface behauptet Date
  /**
   * Konvertiert einen Firestore-Timestamp oder ein Date-Objekt in Millisekunden (Timestamp als Zahl).
   * @param value Das zu konvertierende Datum (Timestamp, Date oder unbekannter Typ).
   * @returns Die Zeit in Millisekunden seit der Epoch oder 0 bei ungültigen Werten.
   */
  toMillis(value: unknown): number {
    if (value instanceof Timestamp) return value.toMillis();
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'string' || typeof value === 'number') {
      return this.dateService.parseDate(value).getTime();
    }
    return 0;
  }

  // Überfällig erst nach Ablauf des Fälligkeitstages, erledigte Tasks zählen nicht
  /**
   * Prüft, ob eine Aufgabe überfällig ist (der Fälligkeitstag ist überschritten und der Status ist nicht 'done').
   * @param task Das zu prüfende Task-Objekt.
   * @returns `true`, wenn die Aufgabe überfällig ist, sonst `false`.
   */
  isTaskOverdue(task: TaskInterface): boolean {
    if (this.isDone(task)) {
      return false;
    }

    const due = this.toMillis(task.dueDate);
    if (!due) {
      return false;
    }

    const endOfDueDay = new Date(due);
    endOfDueDay.setHours(23, 59, 59, 999);
    return endOfDueDay.getTime() < Date.now();
  }

  /**
   * Lädt alle Aufgaben eines Projekts einmalig (ohne Live-Updates).
   * @param projectId Die ID des Projekts.
   * @returns Ein Promise mit allen Aufgaben des Projekts.
   */
  private async getTasksForProjectOnce(projectId: string): Promise<TaskInterface[]> {
    const snapshot = await runInInjectionContext(this.injector, () =>
      getDocs(query(collection(this.firestore, 'tasks'), where('projectId', '==', projectId))),
    );
    return snapshot.docs.map((task) => task.data() as TaskInterface);
  }

  /**
   * Prüft, ob eine Aufgabe in der Spalte „Done“ liegt.
   * @param task Die zu prüfende Aufgabe.
   * @returns `true`, wenn die Aufgabe erledigt ist.
   */
  private isDone(task: TaskInterface): boolean {
    return task.step === DONE_STEP;
  }

  /**
   * Bereitet die Formulardaten für das Speichern in Firestore vor, indem Strings getrimmt und Validierungen durchgeführt werden.
   * @param value Die rohen Formulardaten der Aufgabe.
   * @returns Ein bereinigtes Payload-Objekt ohne IDs und System-Zeitstempel.
   */
  private toPayload(
    value: TaskFormValue,
  ): Omit<CreateTaskPayload, 'step'> {
    if (!value.projectId.trim()) {
      throw new Error('A task project is required.');
    }
    if (!value.title.trim()) {
      throw new Error('A task title is required.');
    }
    if (value.title.length > 50) {
      throw new Error('A task title must not exceed 50 characters.');
    }
    if (!value.dueDate || Number.isNaN(value.dueDate.getTime())) {
      throw new Error('A valid task due date is required.');
    }

    return {
      projectId: value.projectId,
      title: value.title.trim(),
      description: value.description.trim(),
      prio: value.prio,
      categoryId: value.categoryId,
      assignedToUser: [...new Set(value.assignedToUser)],
      subtasks: value.subtasks.map((subtask) => ({ ...subtask, title: subtask.title.trim() })),
      dueDate: this.dateService.toDateOnly(value.dueDate),
    };
  }

  /**
   * Asynchroner Validator, der prüft, ob das Fälligkeitsdatum der Aufgabe nach dem Enddatum des zugehörigen Projekts liegt.
   * @param control Das Formular-Control für das Fälligkeitsdatum.
   * @returns Ein Observable mit Validierungsfehlern oder `null`, wenn alles gültig ist.
   */
  private validateProjectDueDate(
    control: AbstractControl<Date | null>,
  ): Observable<ValidationErrors | null> {
    const projectId = control.parent?.get('projectId')?.value;
    const dueDate = control.value;
    if (typeof projectId !== 'string' || !projectId || !dueDate || Number.isNaN(dueDate.getTime())) {
      return of(null);
    }

    return from(this.getProjectDueDate(projectId)).pipe(
      map((projectDueDate) =>
        this.isAfterCalendarDay(dueDate, projectDueDate) ? { afterProjectEnd: true } : null,
      ),
      catchError((error: unknown) => {
        console.error('Failed to validate task due date against project end date', error);
        return of({ projectDueDateLoadFailed: true });
      }),
    );
  }

  /**
   * Stellt sicher, dass eine Aufgabe angelegt bzw. gespeichert werden darf:
   * Das Projekt muss offen sein und das Fälligkeitsdatum innerhalb des Projektzeitraums liegen.
   * @param value Die zu prüfenden Task-Formulardaten.
   * @returns Ein Promise, das aufgelöst wird, wenn die Aufgabe gespeichert werden darf.
   * @throws {TaskProjectCompletedError} Wenn das Projekt abgeschlossen ist.
   * @throws {TaskProjectDueDateError} Wenn das Projekt nicht geladen werden kann oder das Datum zu spät liegt.
   */
  private async assertTaskWritable(value: TaskFormValue): Promise<void> {
    let projectData: DocumentData;
    let projectDueDate: Date;
    try {
      projectData = await this.getProjectData(value.projectId);
      projectDueDate = this.toProjectDueDate(projectData, value.projectId);
    } catch (error) {
      console.error('Failed to load project end date before writing task', error);
      throw new TaskProjectDueDateError('projectDueDateLoadFailed');
    }

    if (projectData['completed'] === true) {
      throw new TaskProjectCompletedError();
    }
    if (value.dueDate && this.isAfterCalendarDay(value.dueDate, projectDueDate)) {
      throw new TaskProjectDueDateError('afterProjectEnd');
    }
  }

  /**
   * Stellt sicher, dass das Projekt nicht abgeschlossen ist.
   * @param projectId Die ID des Projekts.
   * @returns Ein Promise, das aufgelöst wird, wenn das Projekt offen ist.
   * @throws {TaskProjectCompletedError} Wenn das Projekt abgeschlossen ist.
   */
  private async assertProjectOpen(projectId: string): Promise<void> {
    const projectData = await this.getProjectData(projectId);
    if (projectData['completed'] === true) {
      throw new TaskProjectCompletedError();
    }
  }

  /**
   * Lädt das Fälligkeitsdatum (Enddatum) eines bestimmten Projekts aus Firestore.
   * @param projectId Die ID des Projekts.
   * @returns Ein Promise mit dem Fälligkeitsdatum als `Date`-Objekt.
   */
  private async getProjectDueDate(projectId: string): Promise<Date> {
    return this.toProjectDueDate(await this.getProjectData(projectId), projectId);
  }

  /**
   * Lädt die Rohdaten eines Projekts aus Firestore.
   * @param projectId Die ID des Projekts.
   * @returns Ein Promise mit den Projektdaten.
   * @throws {Error} Wenn das Projekt nicht existiert.
   */
  private async getProjectData(projectId: string): Promise<DocumentData> {
    const projectSnapshot = await runInInjectionContext(this.injector, () =>
      getDoc(doc(this.firestore, 'projects', projectId)),
    );
    if (!projectSnapshot.exists()) {
      throw new Error(`Project ${projectId} does not exist.`);
    }
    return projectSnapshot.data();
  }

  /**
   * Liest das Fälligkeitsdatum aus den Projektdaten, auch aus älteren Speicherformaten.
   * @param projectData Die Rohdaten des Projekts.
   * @param projectId Die ID des Projekts (für die Fehlermeldung).
   * @returns Das Fälligkeitsdatum als `Date`-Objekt.
   * @throws {Error} Wenn kein gültiges Datum vorhanden ist.
   */
  private toProjectDueDate(projectData: DocumentData, projectId: string): Date {
    const value: unknown = projectData['dueDate'];
    const date =
      value instanceof Timestamp || value instanceof Date ||
      typeof value === 'string' || typeof value === 'number'
        ? this.dateService.parseDate(value)
        : null;
    if (!date || Number.isNaN(date.getTime())) {
      throw new Error(`Project ${projectId} has no valid due date.`);
    }
    return date;
  }

  /**
   * Vergleicht zwei Datumsangaben auf Kalendertag-Ebene, um zu prüfen, ob das erste Datum nach dem zweiten liegt.
   * @param date Das zu prüfende Datum (z. B. Task-Fälligkeitsdatum).
   * @param projectDueDate Das Referenzdatum (z. B. Projekt-Fälligkeitsdatum).
   * @returns `true`, wenn das erste Datum nach dem Projekt-Fälligkeitsdatum liegt, sonst `false`.
   */
  private isAfterCalendarDay(date: Date, projectDueDate: Date): boolean {
    const taskDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const projectDay = new Date(
      projectDueDate.getFullYear(),
      projectDueDate.getMonth(),
      projectDueDate.getDate(),
    ).getTime();
    return taskDay > projectDay;
  }
}