import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { WarehouseComponent } from './warehouse/warehouse.component';

const routes: Routes = [
  { path: '', redirectTo: 'warehouse', pathMatch: 'full' }, // Default route
  { path: 'warehouse', component: WarehouseComponent },   // 3D warehouse route
  { path: '**', redirectTo: 'warehouse' }                   // Wildcard route
];

@NgModule({
  imports: [RouterModule.forRoot(routes)],
  exports: [RouterModule]
})
export class AppRoutingModule { }
