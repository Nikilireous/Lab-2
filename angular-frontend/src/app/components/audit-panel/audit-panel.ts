import { DatePipe, isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, DestroyRef, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { debounceTime, Subscription } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ImportResult, StudentEvent } from '../../models/audit';
import { errorMessage } from '../../services/errors';
import { StudentEvents } from '../../services/student-events';

@Component({
  selector: 'app-audit-panel',
  imports: [DatePipe],
  templateUrl: './audit-panel.html',
  styleUrl: './audit-panel.css',
})
export class AuditPanel implements OnInit {
  private http = inject(HttpClient);
  private destroy = inject(DestroyRef);
  readonly events = inject(StudentEvents);
  readonly entries = signal<StudentEvent[]>([]);
  readonly historyLoading = signal(true);
  readonly hasMore = signal(false);
  readonly error = signal('');
  readonly importError = signal('');
  private browser = isPlatformBrowser(inject(PLATFORM_ID));
  private historyRequest?: Subscription;
  readonly uploading = signal(false);
  readonly result = signal<ImportResult | null>(null);
  readonly actionLabels: Record<StudentEvent['action'], string> = {
    created: 'создал', updated: 'изменил', deleted: 'удалил', imported: 'импортировал',
  };
  file?: File;

  ngOnInit(): void {
    if (!this.browser) return;
    this.load();
    this.events.historyChanges$.pipe(debounceTime(150), takeUntilDestroyed(this.destroy)).subscribe(() => this.load());
  }

  choose(event: Event): void {
    this.file = (event.target as HTMLInputElement).files?.[0];
  }

  load(before?: string): void {
    const url = `/api/audit?limit=20${before ? `&before=${encodeURIComponent(before)}` : ''}`;
    this.historyRequest?.unsubscribe();
    this.historyRequest = this.http.get<StudentEvent[]>(url).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: (entries) => {
        this.historyLoading.set(false);
        this.entries.set(before ? [...this.entries(), ...entries] : entries);
        this.hasMore.set(entries.length === 20);
        this.error.set('');
      },
      error: (error) => {
        this.historyLoading.set(false);
        this.error.set(errorMessage(error));
      },
    });
  }

  older(): void {
    const last = this.entries().at(-1);
    if (last) this.load(last.id);
  }

  import(): void {
    if (!this.file || this.uploading()) return;
    this.uploading.set(true);
    this.result.set(null);
    this.importError.set('');
    this.http.post<ImportResult>('/api/students/import', this.file,
      { headers: new HttpHeaders({ 'Content-Type': 'text/csv' }) }).pipe(takeUntilDestroyed(this.destroy))
      .subscribe({
        next: (result) => { this.result.set(result); this.uploading.set(false); this.load(); },
        error: (error) => { this.importError.set(errorMessage(error)); this.uploading.set(false); },
      });
  }
}
