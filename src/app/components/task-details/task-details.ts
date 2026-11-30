import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { provideNativeDateAdapter } from '@angular/material/core';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe } from '@ngx-translate/core';

import { CategoryService } from '../../services/category';
import { DateService } from '../../services/date';
import { NotificationService } from '../../services/notification';
import { TaskProjectCompletedError, TaskProjectDueDateError, TaskService } from '../../services/task';
import { UserService } from '../../services/user';
import { TaskInterface } from '../../models/task';

export interface TaskDetailsData {
  taskId: string;
  /** `true`, wenn das Projekt abgeschlossen ist und die Aufgabe nur angezeigt werden darf. */
  readOnly?: boolean;
}

/**
 * Dialog zum Anzeigen und Bearbeiten von Aufgabendetails.
 * @class
 */
@Component({
  selector: 'app-task-details',
  imports: [
    DatePipe,
    TranslatePipe,
    ReactiveFormsModule,
    MatCardModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSelectModule,
  ],
  providers: [provideNativeDateAdapter()],
  templateUrl: './task-details.html',
  styleUrl: './task-details.scss',
})
export class TaskDetails {
  private readonly data = inject<TaskDetailsData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<TaskDetails>);
  private readonly taskService = inject(TaskService);
  private readonly dateService = inject(DateService);
  private readonly userService = inject(UserService);
  private readonly categoryService = inject(CategoryService);
  private readonly notificationService = inject(NotificationService);

  readonly task = toSignal(this.taskService.getTaskById(this.data.taskId), {
    initialValue: undefined,
  });
  readonly categories = this.categoryService.categories;
  readonly projectUsers = this.userService.projectUsers;
  readonly taskForm = this.taskService.createTaskForm({}, { allowPastDueDate: true });
  readonly isReadOnly = this.data.readOnly === true;
  readonly isDeleting = signal(false);
  readonly isEditing = signal(false);
  readonly isSaving = signal(false);
  readonly newSubtaskTitle = signal('');

  /**
   * Berechnet die zugehörige Kategorie der Aufgabe anhand der Kategorie-ID 
   * oder liefert einen Standard-Fallback-Wert zurück, falls keine gefunden wird.
   */
  readonly category = computed(() => {
    const task = this.task();
    const categories = this.categoryService.categoryMap();
    if (!task || categories.size === 0) {
      return null;
    }
    return categories.get(task.categoryId) ?? { type: 'Unknown', color: 'var(--light-blue)' };
  });

  readonly dueDate = computed(() => {
    return this.dateService.parseOptionalDate(this.task()?.dueDate);
  });

  readonly isOverdue = computed(() => {
    const task = this.task();
    return task ? this.taskService.isTaskOverdue(task) : false;
  });

  readonly prioIcon = computed(() => this.taskService.getPrioIcon(this.task()?.prio ?? 'medium'));

  /**
   * Filtert und sortiert die Benutzer, die der Aufgabe zugewiesen sind, 
   * wobei der aktuell angemeldeten Benutzer in der Liste an erster Stelle steht.
   */
  readonly assignedUsers = computed(() => {
    const assignedIds = this.task()?.assignedToUser ?? [];
    const state = this.userService.state();
    const currentId = state.status === 'ready' ? state.user.id : null;

    return this.userService
      .projectUsers()
      .filter((user) => assignedIds.includes(user.id))
      .map((user) => ({
        id: user.id,
        avatar: user.avatar || '?',
        fullName: `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim(),
        isOwn: user.id === currentId,
      }))
      .sort((a, b) => Number(b.isOwn) - Number(a.isOwn));
  });

  close(): void {
    if (this.isSaving()) {
      return;
    }
    this.dialogRef.close();
  }

  /**
   * Aktiviert den Bearbeitungsmodus für die Aufgabe und initialisiert 
   * das Formular mit den bestehenden Aufgabenwerten.
   */
  startEditing(): void {
    const task = this.task();
    if (!task || task.step === 'done' || this.isReadOnly || this.isSaving()) {
      return;
    }

    this.taskForm.reset({
      projectId: task.projectId,
      title: task.title,
      description: task.description,
      prio: task.prio,
      categoryId: task.categoryId,
      assignedToUser: [...task.assignedToUser],
      subtasks: task.subtasks.map((subtask) => ({ ...subtask })),
      dueDate: this.dateService.parseOptionalDate(task.dueDate),
    });
    this.newSubtaskTitle.set('');
    this.isEditing.set(true);
  }

  /**
   * Bricht den Bearbeitungsmodus ab, setzt das Formular zurück 
   * und verwirft alle nicht gespeicherten Änderungen.
   */
  cancelEditing(): void {
    if (this.isSaving()) {
      return;
    }
    this.isEditing.set(false);
    this.newSubtaskTitle.set('');
    this.taskForm.reset();
  }

  /**
   * Validiert und speichert die geänderten Aufgabendaten in der Datenbank 
   * und behandelt projektspezifische Fälligkeitsdatum-Fehler.
   * @returns Ein Promise, das bei Abschluss aufgelöst wird.
   */
  async saveChanges(): Promise<void> {
    const task = this.task();
    if (!task || this.isSaving()) {
      return;
    }
    if (task.step === 'done') {
      this.isEditing.set(false);
      this.taskForm.reset();
      return;
    }
    if (this.taskForm.invalid || this.taskForm.pending) {
      this.taskForm.markAllAsTouched();
      return;
    }

    this.isSaving.set(true);
    try {
      await this.taskService.updateTask(task.id, this.taskForm.getRawValue());
      this.isEditing.set(false);
      this.notificationService.showSuccess('taskDetail.updated');
    } catch (error) {
      console.error('Failed to update task', error);
      let errorMessage = 'taskDetail.errors.updateFailed';
      if (error instanceof TaskProjectCompletedError) {
        errorMessage = 'task.errors.projectCompleted';
      } else if (error instanceof TaskProjectDueDateError) {
        if (error.code === 'afterProjectEnd') {
          errorMessage = 'addTaskForm.dueDateAfterProjectEnd';
        } else {
          errorMessage = 'addTaskForm.projectDueDateLoadError';
        }
      }
      this.notificationService.showError(errorMessage);
    } finally {
      this.isSaving.set(false);
    }
  }

  /**
   * Aktualisiert den Titel einer bestimmten Unteraufgabe im Formular.
   * @param index Der Index der Unteraufgabe im Array.
   * @param event Das Eingabeereignis des HTML-Inputs.
   */
  updateSubtaskTitle(index: number, event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) {
      return;
    }

    const subtasks = this.taskForm.controls.subtasks.value.map((subtask, subtaskIndex) =>
      subtaskIndex === index ? { ...subtask, title: input.value } : subtask,
    );
    this.taskForm.controls.subtasks.setValue(subtasks);
  }

  /**
   * Aktualisiert den temporären Titel für eine neu hinzuzufügende Unteraufgabe.
   * @param event Das Eingabeereignis des HTML-Inputs.
   */
  setNewSubtaskTitle(event: Event): void {
    const input = event.target;
    if (input instanceof HTMLInputElement) {
      this.newSubtaskTitle.set(input.value);
    }
  }

  /**
   * Aktualisiert den Erledigungsstatus (completed) einer bestimmten Unteraufgabe.
   * @param index Der Index der Unteraufgabe im Array.
   * @param completed Der neue Erledigungsstatus.
   */
  updateSubtaskCompleted(index: number, completed: boolean): void {
    const subtasks = this.taskForm.controls.subtasks.value.map((subtask, subtaskIndex) =>
      subtaskIndex === index ? { ...subtask, completed } : subtask,
    );
    this.taskForm.controls.subtasks.setValue(subtasks);
  }

  /**
   * Fügt eine neue Unteraufgabe zur Liste im Formular hinzu.
   */
  addSubtask(): void {
    const title = this.newSubtaskTitle().trim();
    if (!title) {
      return;
    }

    const subtasks = this.taskForm.controls.subtasks.value;
    this.taskForm.controls.subtasks.setValue([
      ...subtasks,
      { id: String(subtasks.length + 1), title, completed: false },
    ]);
    this.newSubtaskTitle.set('');
  }

  /**
   * Entfernt eine Unteraufgabe anhand ihres Indexes aus dem Formular.
   * @param index Der Index der zu löschenden Unteraufgabe.
   */
  removeSubtask(index: number): void {
    this.taskForm.controls.subtasks.setValue(
      this.taskForm.controls.subtasks.value.filter((_, subtaskIndex) => subtaskIndex !== index),
    );
  }

  /**
   * Öffnet einen Bestätigungsdialog vor dem endgültigen Löschen der Aufgabe.
   */
  confirmDelete(): void {
    const task = this.task();
    if (!task || this.isReadOnly || this.isDeleting() || this.isSaving()) {
      return;
    }

    this.notificationService
      .openConfirmDialog(
        'taskDetail.deleteDialog.title',
        'taskDetail.deleteDialog.message',
        'taskDetail.delete',
        'general.cancel',
        { title: task.title },
      )
      .subscribe((confirmed) => {
        if (confirmed) {
          void this.deleteTask(task);
        }
      });
  }

  /**
   * Löscht die Aufgabe aus der Datenbank und schließt den Dialog.
   * @param task Die zu löschende Aufgabe.
   * @returns Ein Promise, das bei Abschluss aufgelöst wird.
   */
  private async deleteTask(task: TaskInterface): Promise<void> {
    this.isDeleting.set(true);
    try {
      await this.taskService.deleteTask(task);
      this.notificationService.showSuccess('taskDetail.deleted');
      this.dialogRef.close();
    } catch (error) {
      console.error('Failed to delete task', error);
      this.notificationService.showError(
        error instanceof TaskProjectCompletedError
          ? 'task.errors.projectCompleted'
          : 'taskDetail.errors.deleteFailed',
      );
      this.isDeleting.set(false);
    }
  }
}