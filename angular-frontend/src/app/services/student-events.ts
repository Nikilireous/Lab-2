import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import { Subject, timeout } from 'rxjs';
import { StudentEvent } from '../models/audit';
import { AuthStore } from './auth';
import { StudentChanges } from './student-changes';

@Injectable({ providedIn: 'root' })
export class StudentEvents {
  private browser = isPlatformBrowser(inject(PLATFORM_ID));
  private changes = inject(StudentChanges);
  private auth = inject(AuthStore);
  private socket?: WebSocket;
  private retry?: ReturnType<typeof setTimeout>;
  private enabled = false;
  private attempt = 0;
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private seen = new Set<string>();
  readonly notices = signal<StudentEvent[]>([]);
  readonly connected = signal(false);
  readonly historyChanges$ = new Subject<void>();

  setEnabled(enabled: boolean): void {
    if (!this.browser || this.enabled === enabled) return;
    this.enabled = enabled;
    if (enabled) this.connect();
    else {
      clearTimeout(this.retry);
      this.socket?.close();
      this.socket = undefined;
      this.connected.set(false);
      for (const id of this.timers.keys()) this.dismiss(id);
      this.seen.clear();
      this.attempt = 0;
    }
  }

  dismiss(id: string): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.notices.update((items) => items.filter((item) => item.id !== id));
  }

  private show(event: StudentEvent): void {
    if (this.seen.has(event.id)) return;
    this.seen.add(event.id);
    if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value!);
    if (this.notices().length >= 5) this.dismiss(this.notices()[0].id);
    this.notices.update((items) => [...items, event]);
    this.timers.set(event.id, setTimeout(() => this.dismiss(event.id), 7000));
    this.historyChanges$.next();
    this.changes.notify();
  }

  private connect(): void {
    if (!this.enabled || this.socket) return;
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${location.host}/ws`);
    this.socket = socket;
    const handshake = setTimeout(() => socket.close(), 6500);
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      try {
        const message = JSON.parse(data);
        if (message.type === 'student.changed') this.show(message.event);
        if (message.type === 'ready') {
          clearTimeout(handshake);
          this.attempt = 0;
          this.connected.set(true);
        }
        if (message.type === 'ready' || message.type === 'history.refresh') this.historyChanges$.next();
      } catch { /* Ignore malformed frames. */ }
    };
    socket.onclose = () => {
      clearTimeout(handshake);
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.connected.set(false);
      if (this.enabled) {
        const delay = Math.min(30000, 3000 * 2 ** Math.min(this.attempt++, 4));
        this.retry = setTimeout(() => {
          if (!this.enabled) return;
          this.auth.me().pipe(timeout(5000)).subscribe({
            next: () => { if (this.auth.isAdmin()) this.connect(); },
            error: () => this.connect(),
          });
        }, delay);
      }
    };
    socket.onerror = () => socket.close();
  }
}
