import type { ShelfBook } from '@reader/foundation-contracts';

export interface BookGroup {
  groupId: number;
  groupName: string;
  order: number;
  enableRefresh: boolean;
  show: boolean;
}

export interface ShelfReadRecord {
  deviceId: string;
  bookName: string;
  readTime: number;
  lastRead: number;
}

export interface BookshelfManagementData {
  groups: BookGroup[];
  books: ShelfBook[];
  records: ShelfReadRecord[];
  totalReadTime: number;
  latestReadAt: number;
}
