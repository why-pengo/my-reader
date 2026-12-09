import { Routes } from '@angular/router';
import { Library } from './library/library';
import { Reader } from './reader/reader';

export const routes: Routes = [
  { path: '', component: Library },
  { path: 'read/:id', component: Reader },
];
