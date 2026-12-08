import { Component, DestroyRef, inject, makeStateKey, OnInit, signal, TransferState } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BehaviorSubject, debounceTime, distinctUntilChanged, finalize, map, skip } from 'rxjs';
import { AuthStore } from '../../services/auth';
import { errorMessage } from '../../services/errors';
import { Filters, Student, StudentPage } from '../../models/student';
import { StudentsApi } from '../../services/students';
import { StudentSearch } from '../../services/student-search';
import { StudentChanges } from '../../services/student-changes';
import { StudentFilters } from '../../components/student-filters/student-filters';
import { StudentList } from '../../components/student-list/student-list';

const initialPageKey = makeStateKey<StudentPage | null>('students.initialPage');

@Component({
  selector: 'app-students',
  imports: [RouterLink, StudentFilters, StudentList],
  templateUrl: './students.html',
  styleUrl: './students.css',
})
export class StudentsPage implements OnInit {
  private fb = inject(FormBuilder);
  private api = inject(StudentsApi);
  private search = inject(StudentSearch);
  private destroy = inject(DestroyRef);
  private changes = inject(StudentChanges);
  readonly auth = inject(AuthStore);
  private transfer = inject(TransferState);
  private initialPage = this.transfer.get(initialPageKey, null);
  readonly form = this.fb.nonNullable.group({
    search: '',
    fullName: '',
    group: '',
    isuId: '',
    dormitory: '',
    room: '',
    isForeign: '',
    notes: '',
    settlementDate: '',
    dateFrom: '',
    dateTo: '',
  });
  readonly sort = signal('isuId');
  readonly order = signal('asc');
  readonly page = signal(1);
  readonly size = signal(10);
  readonly resetKey = signal(0);
  readonly requestSize = () => this.size() === 0 ? 100 : this.size();
  readonly items = signal<Student[]>(this.initialPage?.items ?? []);
  readonly total = signal(this.initialPage?.total ?? 0);
  readonly loading = signal(!this.initialPage);
  readonly error = signal('');
  readonly deleting = signal<string | null>(null);
  readonly pages = () => Math.max(1, Math.ceil(this.total() / this.requestSize()));
  private reload$ = new BehaviorSubject(false);
  ngOnInit(): void {
    this.changes.changes$.pipe(takeUntilDestroyed(this.destroy)).subscribe(() => this.reload(true));
    this.form.valueChanges
      .pipe(
        debounceTime(250),
        map((value) => JSON.stringify(value)),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe(() => {
        this.page.set(1);
        this.resetKey.update((value) => value + 1);
        this.reload();
      });
    this.transfer.remove(initialPageKey);
    const queries = this.reload$.pipe(
      skip(this.initialPage ? 1 : 0),
      map((silent) => ({
        filters: this.form.getRawValue() as Filters,
        sort: this.sort(),
        order: this.order(),
        page: this.page(),
        size: this.requestSize(),
        silent,
      })),
    );
    this.search
      .watch(queries)
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe((state) => {
        this.loading.set(state.loading);
        if ('data' in state) {
          this.error.set('');
          this.items.set(state.data.items);
          this.total.set(state.data.total);
          if (import.meta.env.SSR) this.transfer.set(initialPageKey, state.data);
        }
        if ('error' in state) {
          this.error.set(state.error);
          this.items.set([]);
          this.total.set(0);
        }
      });
  }
  reload(silent = false): void {
    this.reload$.next(silent);
  }
  reset(): void {
    this.form.reset();
  }
  setSort(value: string): void {
    this.sort.set(value);
    this.page.set(1);
    this.resetKey.update((current) => current + 1);
    this.reload();
  }
  toggleOrder(): void {
    this.order.set(this.order() === 'asc' ? 'desc' : 'asc');
    this.page.set(1);
    this.resetKey.update((current) => current + 1);
    this.reload();
  }
  setSize(value: number): void {
    if (![0, 10, 20, 50, 100].includes(value)) return;
    this.size.set(value);
    this.page.set(1);
    this.resetKey.update((current) => current + 1);
    this.reload();
  }
  go(page: number): void {
    if ((this.loading() && this.size() !== 0) || page < 1 || page > this.pages()) return;
    this.page.set(page);
    this.reload();
  }
  remove(student: Student): void {
    if (!this.auth.isAdmin() || this.deleting() || !confirm(`Удалить ${student.fullName}?`)) return;
    this.deleting.set(student.isuId);
    this.api
      .delete(student.isuId)
      .pipe(finalize(() => this.deleting.set(null)))
      .subscribe({
        next: () => {
          this.page.set(1);
          this.resetKey.update((current) => current + 1);
          this.reload();
        },
        error: (err) => this.error.set(errorMessage(err)),
      });
  }
}
