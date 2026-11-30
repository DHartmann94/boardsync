import { AsyncPipe } from '@angular/common';
import { runInInjectionContext, OnInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, Injector, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { CdkDrag, CdkDragDrop, CdkDragPlaceholder, CdkDropList, CdkDropListGroup, transferArrayItem } from '@angular/cdk/drag-drop';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { Observable, catchError, debounceTime, distinctUntilChanged, map, of, shareReplay, startWith, switchMap, filter, tap } from 'rxjs';

import { ProjectService } from '../../services/project';
import { UserService } from '../../services/user';
import { TaskProjectCompletedError, TaskService } from '../../services/task';
import { NotificationService } from '../../services/notification';
import { ProjectInterface } from '../../models/project';
import { TaskInterface } from '../../models/task';
import { Task } from '../task/task';
import { AddTasks } from '../add-tasks/add-tasks';
import { TaskDetails } from '../task-details/task-details';
import { ProjectDetails } from '../project-details/project-details';

interface BoardColumn {
  id: string;
  title: string;
  tasks: TaskInterface[];
}

const LAST_PROJECT_STORAGE_KEY = 'board.lastProjectId';

/**
 * Prüft, ob zwei Projektstände dieselben Tasks und Mitglieder betreffen.
 * @param a Der vorherige Projektstand.
 * @param b Der neue Projektstand.
 * @returns `true`, wenn Projekt-ID und Mitglieder unverändert sind.
 */
function isSameTaskScope(a: ProjectInterface, b: ProjectInterface): boolean {
  return a.id === b.id && a.memberIds.join() === b.memberIds.join();
}

/**
 * Zeigt das Aufgabenboard und ermöglicht die Interaktion mit seinen Spalten.
 * @class
 */
@Component({
  selector: 'app-board',
  imports: [
    AsyncPipe,
    ReactiveFormsModule,
    TranslatePipe,
    MatFormFieldModule,
    MatInputModule,
    MatIconModule,
    MatButtonModule,
    MatAutocompleteModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    CdkDropListGroup,
    CdkDropList,
    CdkDrag,
    CdkDragPlaceholder,
    Task,
  ],
  templateUrl: './board.html',
  styleUrl: './board.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Board implements OnInit {
  // Services
  private readonly projectService = inject(ProjectService);
  private readonly userService = inject(UserService);
  private readonly taskService = inject(TaskService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly injector = inject(Injector);
  private readonly notificationService = inject(NotificationService);
  private readonly dialog = inject(MatDialog);

  // Form Controls
  readonly projectSearchControl = new FormControl<ProjectInterface | string | null>('');
  readonly searchControl = new FormControl<string>('', { nonNullable: true });

  // State
  readonly selectedProject = signal<ProjectInterface | null>(null);
  // Abgeschlossene Projekte sind schreibgeschützt: keine neuen, verschobenen oder geänderten Tasks
  readonly isProjectCompleted = computed(() => this.selectedProject()?.completed === true);
  // Startet mit true, damit der Spinner sofort sichtbar ist
  readonly isLoadingTasks = signal(true);

  readonly columns = signal<BoardColumn[]>([
    { id: 'todo', title: 'To do', tasks: [] },
    { id: 'inProgress', title: 'In progress', tasks: [] },
    { id: 'awaitFeedback', title: 'Await feedback', tasks: [] },
    { id: 'done', title: 'Done', tasks: [] },
  ]);

  // Projekte laden basierend auf User-ID
  /**
   * Ein RxJS-Stream zur Überwachung des Benutzerstatus und zum Laden
   * der zugehörigen Projekte aus Firestore, an denen der Benutzer beteiligt ist.
   */
  private readonly projects$ = toObservable(this.userService.state).pipe(
    map((state) => (state.status === 'ready' ? state.user.id : null)),
    distinctUntilChanged(),
    switchMap((uid) => (uid ? this.loadProjects(uid) : of([] as ProjectInterface[]))),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  // Für das Autocomplete im Template
  /**
   * Ein Observable, das die Liste der verfügbaren Projekte basierend auf 
   * dem Suchfeld filtert und für das Autocomplete-Dropdown im Template bereitstellt.
   */
  readonly filteredProjects = this.projectSearchControl.valueChanges.pipe(
    startWith(''),
    switchMap((value) =>
      this.projects$.pipe(
        map((projects) => {
          const term = typeof value === 'string' ? value.trim().toLowerCase() : '';
          return term ? projects.filter((p) => p.title.toLowerCase().includes(term)) : projects;
        })
      )
    )
  );

  /**
   * Initialisierungs-Lifecycle-Hook der Komponente. 
   * Prüft den Bereitschaftsstatus des Benutzers und startet die Projektinitialisierung 
   * sowie die Echtzeit-Task-Synchronisation.
   */
  ngOnInit() {
    this.userService.isReady()
      .then((state) => {
        if (state.status === 'ready') {
          this.initProjectSync();
          this.initTaskSync();
        } else {
          this.isLoadingTasks.set(false);
        }
      })
      .catch((error) => {
        console.error('Error checking user readiness:', error);
        this.isLoadingTasks.set(false);
      });
  }

  // --- Projekt-Logik ---
  /**
   * Lädt alle Projekte aus Firestore, bei denen die gegebene Benutzer-ID 
   * in den Mitgliedern enthalten ist.
   * @param uid Die eindeutige ID des Benutzers.
   * @returns Ein Observable mit einer Liste von Projekten.
   */
  private loadProjects(uid: string): Observable<ProjectInterface[]> {
    return this.projectService.getProjectsForUser(uid).pipe(
      // User hat keine Projekte: Es wird kein Projekt gewählt, daher kommt keine
      // Task-Antwort mehr, die den Spinner beenden könnte
      tap((projects) => {
        if (projects.length === 0) {
          this.isLoadingTasks.set(false);
        }
      }),
      catchError((error) => {
        console.error('Firestore error while loading projects:', error);
        this.notificationService.showError('board.errors.loadProjectsFailed');
        this.isLoadingTasks.set(false);
        return of([] as ProjectInterface[]);
      })
    );
  }

  /**
   * Hält die Projektauswahl dauerhaft mit Firestore synchron: Beim Start wird das zuletzt
   * verwendete Projekt gewählt, danach wird das gewählte Projekt bei jeder Änderung
   * aktualisiert bzw. ersetzt, falls es gelöscht wurde.
   */
  private initProjectSync(): void {
    this.projects$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((projects) => this.syncSelectedProject(projects));
  }

  /**
   * Übernimmt den aktuellen Firestore-Stand des gewählten Projekts. Ist es nicht mehr
   * vorhanden, wird auf das erste verfügbare Projekt gewechselt oder das Board geleert.
   * @param projects Die aktuelle Projektliste des Benutzers.
   */
  private syncSelectedProject(projects: ProjectInterface[]): void {
    const currentProject = this.selectedProject();
    // Leere Zwischenwerte beim Start ignorieren, solange noch nichts gewählt ist
    if (projects.length === 0 && !currentProject) return;

    const preferredId = currentProject?.id ?? this.readLastProjectId();
    const project = projects.find((p) => p.id === preferredId) ?? projects[0];
    if (!project) {
      this.clearSelectedProject();
      return;
    }

    this.onProjectSelected(project);
    if (!this.isTypingProjectSearch()) {
      this.projectSearchControl.setValue(project);
    }
  }

  /**
   * Prüft, ob der Benutzer gerade einen Suchbegriff ins Projektfeld tippt,
   * damit dessen Eingabe nicht durch ein Live-Update überschrieben wird.
   * @returns `true`, wenn das Feld einen nicht leeren Freitext enthält.
   */
  private isTypingProjectSearch(): boolean {
    const value = this.projectSearchControl.value;
    return typeof value === 'string' && value.trim() !== '';
  }

  /**
   * Liest die ID des zuletzt gewählten Projekts aus dem lokalen Speicher.
   * @returns Die Projekt-ID oder `null`, falls keine vorhanden oder der Speicher nicht verfügbar ist.
   */
  private readLastProjectId(): string | null {
    try {
      return localStorage.getItem(LAST_PROJECT_STORAGE_KEY);
    } catch {
      return null;
    }
  }

  displayProject(project: ProjectInterface | string | null): string {
    return typeof project === 'string' ? project : (project?.title ?? '');
  }

  /**
   * Setzt das aktuell ausgewählte Projekt im State und speichert dessen ID 
   * im lokalen Speicher des Browsers.
   * @param project Das auszuwählende Projekt.
   */
  onProjectSelected(project: ProjectInterface): void {
    this.selectedProject.set(project);
    try {
      localStorage.setItem(LAST_PROJECT_STORAGE_KEY, project.id);
    } catch { }
  }

  // --- Projekt-Details ---
  /**
   * Öffnet den Dialog zur Ansicht und Bearbeitung der Projektdetails.
   */
  openProjectDetails(): void {
    const project = this.selectedProject();
    if (!project) return;

    // Kein afterClosed nötig: Änderungen und Löschungen kommen über initProjectSync an
    this.dialog.open(ProjectDetails, {
      data: { project },
      panelClass: 'task-detail-dialog',
      width: '525px',
      maxWidth: '95vw',
      autoFocus: false,
    });
  }

  /**
   * Öffnet den Dialog zum Hinzufügen einer neuen Aufgabe im aktuellen Projekt.
   */
  openAddTaskDialog(): void {
    const project = this.selectedProject();
    if (!project || this.isProjectCompleted()) return;

    this.dialog.open(AddTasks, {
      data: { projectId: project.id },
      panelClass: 'add-task-dialog',
      width: '760px',
      maxWidth: '96vw',
      maxHeight: '90vh',
      autoFocus: false,
    });
  }

  /**
   * Hebt die Projektauswahl auf und leert das Board, wenn keine Projekte mehr vorhanden sind.
   */
  private clearSelectedProject(): void {
    this.selectedProject.set(null);
    this.projectSearchControl.setValue('');
    this.columns.update((cols) => cols.map((col) => ({ ...col, tasks: [] })));
    this.isLoadingTasks.set(false);
    try {
      localStorage.removeItem(LAST_PROJECT_STORAGE_KEY);
    } catch { }
  }

  // --- Task-Logik & Echtzeit-Synchronisation ---
  /**
   * Initialisiert die Echtzeit-Synchronisation für Aufgaben des aktuell ausgewählten Projekts
   * und verarbeitet Änderungen im Suchfilter.
   */
  private initTaskSync(): void {
    runInInjectionContext(this.injector, () => {
      toObservable(this.selectedProject).pipe(
        filter((project): project is ProjectInterface => project !== null),
        // Live-Updates (z. B. neuer Titel) sollen die Tasks nicht neu laden
        distinctUntilChanged(isSameTaskScope),
        tap(() => this.isLoadingTasks.set(true)),
        switchMap((project) => {
          this.userService.loadUsersForProject(project.memberIds).catch((err) => {
            console.error('Failed to load users for project', err);
          });

          return this.taskService.getTasksForProject(project.id).pipe(
            catchError(() => {
              this.notificationService.showError('board.errors.loadTasksFailed');
              return of([] as TaskInterface[]);
            })
          );
        }),
        tap(() => this.isLoadingTasks.set(false)),
        switchMap((tasks) =>
          this.searchControl.valueChanges.pipe(
            debounceTime(200),
            startWith(this.searchControl.value),
            map((term) => ({ tasks, term: term.trim().toLowerCase() }))
          )
        ),
        takeUntilDestroyed(this.destroyRef)
      ).subscribe(({ tasks, term }) => {
        this.updateColumnsWithTasks(tasks, term);
      });
    });
  }

  /**
   * Filtert und sortiert die Aufgaben anhand des Suchbegriffs und teilt sie 
   * den entsprechenden Spalten des Kanban-Boards zu.
   * @param tasks Die Liste aller Aufgaben des Projekts.
   * @param term Der aktuelle Suchbegriff zum Filtern.
   */
  private updateColumnsWithTasks(tasks: TaskInterface[], term: string): void {
    const filtered = tasks.filter((task) => {
      if (!term) return true;
      return (
        task.title.toLowerCase().includes(term) ||
        task.description?.toLowerCase().includes(term)
      );
    }).sort((a, b) => this.taskService.toMillis(a.createdAt) - this.taskService.toMillis(b.createdAt));

    const currentColumns = [
      { id: 'todo', title: 'To do', tasks: [] as TaskInterface[] },
      { id: 'inProgress', title: 'In progress', tasks: [] as TaskInterface[] },
      { id: 'awaitFeedback', title: 'Await feedback', tasks: [] as TaskInterface[] },
      { id: 'done', title: 'Done', tasks: [] as TaskInterface[] },
    ];

    for (const task of filtered) {
      const col = currentColumns.find((c) => c.id === task.step) ?? currentColumns[0];
      col.tasks.push(task);
    }

    this.columns.set(currentColumns);
    this.cdr.markForCheck();
  }

  // --- Task-Details ---
  /**
   * Öffnet den Detail-Dialog für eine spezifische Aufgabe.
   * @param task Die anzuzeigende Aufgabe.
   */
  openTask(task: TaskInterface): void {
    this.dialog.open(TaskDetails, {
      data: { taskId: task.id, readOnly: this.isProjectCompleted() },
      panelClass: 'task-detail-dialog',
      width: '525px',
      maxWidth: '95vw',
      autoFocus: false,
    });
  }

  // --- Drag & Drop ---
  /**
   * Verarbeitet das Verschieben einer Aufgabe per Drag & Drop zwischen Kanban-Spalten 
   * und aktualisiert den Status in der Datenbank.
   * @param event Das Drag-and-Drop-Ereignis von Angular CDK.
   * @returns Ein Promise, das bei Abschluss aufgelöst wird.
   */
  async onTaskDropped(event: CdkDragDrop<TaskInterface[]>): Promise<void> {
    if (event.previousContainer === event.container) {
      return;
    }

    const task = event.previousContainer.data[event.previousIndex];
    const newStep = event.container.id;

    if (newStep === 'done' && task.step !== 'awaitFeedback') {
      this.notificationService.showError('board.errors.doneRequiresFeedback');
      return;
    }

    if (newStep === 'done' && this.hasOpenSubtasks(task)) {
      this.notificationService.showError('board.errors.subtasksNotCompleted');
      return;
    }

    const previousStep = task.step;

    transferArrayItem(
      event.previousContainer.data,
      event.container.data,
      event.previousIndex,
      event.currentIndex,
    );
    task.step = newStep;

    try {
      await this.taskService.updateTaskStep(task, newStep);
    } catch (error) {
      transferArrayItem(
        event.container.data,
        event.previousContainer.data,
        event.currentIndex,
        event.previousIndex,
      );
      task.step = previousStep;
      this.columns.update((cols) => [...cols]);
      this.notificationService.showError(
        error instanceof TaskProjectCompletedError
          ? 'task.errors.projectCompleted'
          : 'board.errors.moveFailed',
      );
    }
  }

  private hasOpenSubtasks(task: TaskInterface): boolean {
    return task.subtasks?.some((subtask) => !subtask.completed) ?? false;
  }
}