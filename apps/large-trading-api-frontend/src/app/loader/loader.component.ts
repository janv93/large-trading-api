import { ChangeDetectionStrategy, Component, OnDestroy, signal } from '@angular/core';

@Component({
  selector: 'loader',
  templateUrl: './loader.component.html',
  styleUrls: ['./loader.component.scss'],
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoaderComponent implements OnDestroy {
  public readonly isShown = signal(true);

  private intervalId: ReturnType<typeof setInterval>;
  private restartId?: ReturnType<typeof setTimeout>;

  constructor() {
    this.intervalId = setInterval(() => {
      this.isShown.set(false);
      this.restartId = setTimeout(() => this.isShown.set(true));
    }, 4000);
  }

  public ngOnDestroy(): void {
    clearInterval(this.intervalId);
    clearTimeout(this.restartId);
  }
}
