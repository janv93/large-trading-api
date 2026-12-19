import { Directive, ElementRef } from '@angular/core';

@Directive({
  selector: 'input[type=text], input[type=number], input:not([type])',
  host: { '(click)': 'input.nativeElement.select()' },
})
export class SelectInputOnClickDirective {
  constructor(protected readonly input: ElementRef<HTMLInputElement>) {}
}
