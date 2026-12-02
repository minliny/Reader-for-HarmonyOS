export interface ReaderDirectoryNavigationNode {
  nodeId: string;
  parentId?: string;
  depth: number;
  title: string;
  displayTitle?: string;
  isVip?: boolean;
  isPay?: boolean;
  contextTitle?: string;
  kind: 'group' | 'target' | 'disabled';
  chapterIndex?: number;
  chapterOffsetScalar?: number;
  hasChildren: boolean;
  expanded: boolean;
  parentTitle?: string;
  readableDescendantCount?: number;
}
