const MODEL_FIT: readonly string[] = ["full", "short", "icon"];

export function modelPickerFit(header: HTMLElement, overflows: () => boolean, remeasure: () => void) {
  let step = 0;
  let sliding = false;
  let released = false;
  const show = (next: number) => {
    if (step === next) return false;
    step = next;
    if (next === 0) delete header.dataset.modelFit;
    else header.dataset.modelFit = MODEL_FIT[next];
    return true;
  };
  const fitting = (currentlyOverflows: boolean) => {
    let mutated = false;
    let doesOverflow = currentlyOverflows;
    while (step < MODEL_FIT.length - 1 && doesOverflow) {
      mutated = show(step + 1) || mutated;
      doesOverflow = overflows();
    }
    if (doesOverflow) return { to: step, mutated };
    while (step > 0) {
      const current = step;
      mutated = show(current - 1) || mutated;
      if (!overflows()) continue;
      mutated = show(current) || mutated;
      break;
    }
    return { to: step, mutated };
  };
  const fit = () => {
    if (released || sliding) return;
    step = Math.max(0, MODEL_FIT.indexOf(header.dataset.modelFit ?? ""));
    const from = step;
    const currentlyOverflows = overflows();
    if ((from === 0 && !currentlyOverflows) || (from === MODEL_FIT.length - 1 && currentlyOverflows)) return;
    header.toggleAttribute("data-model-measure", true);
    const { to, mutated } = fitting(currentlyOverflows);
    if (to === from) {
      if (mutated) {
        show(from);
        header.getBoundingClientRect();
      }
      header.removeAttribute("data-model-measure");
      return;
    }
    show(from);
    header.getBoundingClientRect();
    header.removeAttribute("data-model-measure");
    show(to);
    header.getBoundingClientRect();
    sliding = true;
    const slides = header.querySelector(".provider-model-trigger")?.getAnimations({ subtree: true }) ?? [];
    void Promise.allSettled(slides.map((slide) => slide.finished)).then(() => {
      sliding = false;
      if (!released) remeasure();
    });
  };
  const stop = () => {
    released = true;
  };
  return { fit, stop };
}
