import { Component, inject, OnInit, signal } from '@angular/core';
import { AuthStore } from '../../services/auth';
import { errorMessage } from '../../services/errors';

@Component({
  selector: 'app-profile',
  templateUrl: './profile.html',
  styleUrl: './profile.css',
})
export class ProfilePage implements OnInit {
  readonly auth = inject(AuthStore);
  readonly loading = signal(!this.auth.user());
  readonly error = signal('');
  ngOnInit(): void {
    this.auth.ensureUser().subscribe({
      next: () => this.loading.set(false),
      error: (err) => {
        this.loading.set(false);
        this.error.set(errorMessage(err));
      },
    });
  }
}
