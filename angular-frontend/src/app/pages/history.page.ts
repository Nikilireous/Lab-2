import type { RouteMeta } from '@analogjs/router';
import { adminGuard } from '../services/auth';

export const routeMeta: RouteMeta = { canActivate: [adminGuard] };
export { HistoryPage as default } from './history/history';
