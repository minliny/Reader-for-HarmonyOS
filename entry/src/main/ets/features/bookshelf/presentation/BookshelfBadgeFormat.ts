export interface BookshelfUnreadBadge {
  readonly visible: boolean;
  readonly text: string;
  readonly accessibilityText: string;
}

/** Cap visible cover unread badge at 99+ while retaining exact chapter count for accessibility. */
export function formatBookshelfUnreadBadge(unreadCount: number | undefined): BookshelfUnreadBadge {
  if (unreadCount === undefined || !Number.isFinite(unreadCount)) {
    return { visible: false, text: '', accessibilityText: '' };
  }
  const count = Math.trunc(unreadCount);
  if (count <= 0) {
    return { visible: false, text: '', accessibilityText: '' };
  }
  return {
    visible: true,
    text: count > 99 ? '更新 99+ 章' : `更新 ${count} 章`,
    accessibilityText: `更新 ${count} 章`,
  };
}
