import type { ReaderSourceCategory } from '../../../common/ReaderSourceCategoryTypes';

export type DiscoverKind = {
  title: string;
  url: string;
};

export type DiscoverBook = {
  sourceId: string;
  bookId: string;
  name: string;
  author: string;
  coverUrl: string;
  intro: string;
  category: ReaderSourceCategory;
};

export type DiscoverSource = {
  sourceId: string;
  name: string;
  category: ReaderSourceCategory;
};
