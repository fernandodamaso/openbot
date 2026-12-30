const NEAR_VIEWPORT_MARGIN = "400px 0px";
export const FACE_VIEWPORT_MARGIN = "1000px 0px";

export function watchNearViewport(
  element: Element,
  onNear: () => void,
  rootMargin: string = NEAR_VIEWPORT_MARGIN,
): () => void {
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
    { rootMargin },
  );
  observer.observe(element);
  return () => observer.disconnect();
}
