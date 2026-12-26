const END_SLACK = 24;

export interface BottomStick {
  toEnd: () => void;
  stop: () => void;
}

export function stickToBottom(list: HTMLElement): BottomStick {
  let atEnd = true;
  let lastTop = list.scrollTop;
  const toEnd = () => {
    atEnd = true;
    list.scrollTop = list.scrollHeight;
    lastTop = list.scrollTop;
  };
  const onScroll = () => {
    const top = list.scrollTop;
    if (list.scrollHeight - top - list.clientHeight <= END_SLACK) atEnd = true;
    else if (top < lastTop) atEnd = false;
    lastTop = top;
  };
  const resize = new ResizeObserver(() => {
    if (atEnd) toEnd();
  });
  const watchRows = () => {
    for (const row of list.children) resize.observe(row);
  };
  const rows = new MutationObserver(() => {
    watchRows();
    if (atEnd) toEnd();
  });
  watchRows();
  rows.observe(list, { childList: true });
  list.addEventListener("scroll", onScroll, { passive: true });
  return {
    toEnd,
    stop: () => {
      list.removeEventListener("scroll", onScroll);
      rows.disconnect();
      resize.disconnect();
    },
  };
}
