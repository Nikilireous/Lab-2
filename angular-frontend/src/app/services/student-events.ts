import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { StudentEvent } from '../models/audit';
import { StudentChanges } from './student-changes';

@Injectable({ providedIn: 'root' })
export class StudentEvents {
  private browser = isPlatformBrowser(inject(PLATFORM_ID));
  private changes = inject(StudentChanges);
  private socket?: WebSocket;
  private retry?: ReturnType<typeof setTimeout>;
  private enabled = false;
  readonly latest = signal<StudentEvent | null>(null);
  readonly connected = signal(false);
  readonly events$ = new Subject<StudentEvent>();

  setEnabled(enabled: boolean): void {
    if (!this.browser || this.enabled === enabled) return;
    this.enabled = enabled;
    if (enabled) this.connect();
    else {
      clearTimeout(this.retry);
      this.socket?.close();
      this.socket = undefined;
      this.connected.set(false);
      this.latest.set(null);
    }
  }

  dismiss(): void { this.latest.set(null); }

  private connect(): void {
    if (!this.enabled || this.socket) return;
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${location.host}/ws`);
    this.socket = socket;
    socket.onopen = () => this.connected.set(true);
    socket.onmessage = ({ data }) => {
      try {
        const message = JSON.parse(data);
        if (message.type !== 'student.changed') return;
        const event = message.event as StudentEvent;
        this.latest.set(event);
        this.events$.next(event);
        this.changes.notify();
      } catch { /* An invalid notification does not interrupt the connection. */ }
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.connected.set(false);
      if (this.enabled) this.retry = setTimeout(() => this.connect(), 3000);
    };
    socket.onerror = () => socket.close();
  }
}
