import type { Item, Q } from "./store";

function canSharePage(q: Item) {
  return (
    q.groupId !== "-" &&
    q.kind !== "编程题" &&
    !/听力|完形填空|语法填空|七选五|写作|翻译|词汇与语法/.test(q.chapter)
  );
}

export function readingKey(q: Item) {
  return canSharePage(q) ? q.groupId : undefined;
}

// Keep the original records and IDs for grading, sync and per-question tools.
export function questionPages<T extends Item & Partial<Q>>(items: T[]) {
  const pages: T[][] = [];
  const groups = new Map<string, T[]>();
  let previous: T | undefined;
  for (const item of items) {
    const key = readingKey(item);
    let page = key ? groups.get(key) : undefined;
    // Old offline banks may predate group IDs.
    if (
      !item.groupId &&
      item.material &&
      previous &&
      !previous.groupId &&
      canSharePage(item) &&
      canSharePage(previous) &&
      item.chapter === previous.chapter &&
      item.directions === previous.directions &&
      item.material === previous.material
    )
      page = pages.at(-1);
    if (!page) {
      page = [];
      pages.push(page);
      if (key) groups.set(key, page);
    }
    page.push(item);
    previous = item;
  }
  for (const page of groups.values())
    page.sort(
      (a, b) => (a.groupOrder || Infinity) - (b.groupOrder || Infinity),
    );
  return pages;
}
