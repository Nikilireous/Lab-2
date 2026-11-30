export interface StudentEvent {
  id: string;
  at: string;
  actor: string;
  action: 'created' | 'updated' | 'deleted' | 'imported';
  isuId: string;
}

export interface ImportResult {
  created: number;
  conflicts: number;
  invalid: number;
  errors: { line: number; message: string }[];
}
