import { Component } from '@angular/core';
import { AuditPanel } from '../../components/audit-panel/audit-panel';

@Component({
  imports: [AuditPanel],
  templateUrl: './history.html',
  styleUrl: './history.css',
})
export class HistoryPage {}
