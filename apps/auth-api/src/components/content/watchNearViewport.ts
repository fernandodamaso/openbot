const NEAR_VIEWPORT_MARGIN = "400px 0px";

export function watchNearViewport(element: Element, onNear: () => void): () => void {
  if (!globalThis.IntersectionObserver) {
    onNear();
    return () => {};
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      onNear();
      observer.disconnect();
    },
    { rootMargin: NEAR_VIEWPORT_MARGIN },
  );
  observer.observe(element);
  return () => observer.disconnect();
}
