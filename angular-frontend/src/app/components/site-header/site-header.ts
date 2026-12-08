import { DatePipe } from '@angular/common';
import { Component, effect, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AuthStore } from '../../services/auth';
import { StudentEvents } from '../../services/student-events';
import { StudentEvent } from '../../models/audit';

@Component({
  selector: 'app-site-header',
  imports: [RouterLink, RouterLinkActive, DatePipe],
  templateUrl: './site-header.html',
  styleUrl: './site-header.css',
})
export class SiteHeader {
  readonly auth = inject(AuthStore);
  readonly events = inject(StudentEvents);
  readonly actionLabels: Record<StudentEvent['action'], string> = {
    created: 'создан', updated: 'изменён', deleted: 'удалён', imported: 'импортирован',
  };

  constructor() {
    effect(() => this.events.setEnabled(this.auth.isAdmin()));
  }
}
