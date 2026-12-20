// A pixel offset alone becomes meaningless when the old DOM is replaced and
// content-visibility starts estimating offscreen message heights again. Keep
// native scroll anchoring during wheel input; only compensate across rebuilds.
export interface ReadingPosition { top: number; index: number; offset: number }
export function readingPosition(main: HTMLElement, log: HTMLElement): ReadingPosition {
  const top = main.scrollTop;
  const y = main.getBoundingClientRect().top;
  const blocks = log.children;
  let low = 0, high = blocks.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (blocks[mid].getBoundingClientRect().bottom < y + 1) low = mid + 1;
    else high = mid;
  }
  return { top, index: low, offset: blocks[low] ? blocks[low].getBoundingClientRect().top - y : 0 };
}
export function restoreReading(main: HTMLElement, log: HTMLElement, position?: ReadingPosition) {
  const block = position && log.children[position.index];
  if (!block) { main.scrollTop = position?.top ?? 0; return; }
  const y = main.getBoundingClientRect().top;
  main.scrollTop += block.getBoundingClientRect().top - y - position.offset;
}
