export interface StudentEvent {
  id: string;
  at: string;
  actor: string;
  actorId: string | null;
  objectType: 'student';
  action: 'created' | 'updated' | 'deleted' | 'imported';
  isuId: string;
}

export interface ImportResult {
  created: number;
  conflicts: number;
  invalid: number;
  errors: { line: number; message: string }[];
}
