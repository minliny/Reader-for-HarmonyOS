// GENERATED FILE — DO NOT EDIT.
// Generator: scripts/generate-protocol-bindings.mjs
// Inputs and SHA-256 fingerprints:
//   protocol/reader-command.schema.json  90eaf02f65f0cf6ac86ba3b66093966ce88d25a3c0bd5a6c8e663514725206a0
//   protocol/reader-event.schema.json  0bc44a388283bde5f6e737d45faba7516941dcbefc5141fde10a752d3b7f6dce
//   protocol/reader-runtime-config.schema.json  25a1d92ed101ee6710c23577a4e560f3e2af07f0edf811600d95d7ef538c5239
//   protocol/reader-m2-bindings.schema.json  c0b186444af2c1e8facaa385f27393d66e6a573be1d1399ba86831be93b339aa
//   protocol/reader-m2-host.schema.json  f74615cd4fa59a1d5b284f36cc958fa05c55432e9d9d773a1540c2114de4ea98
//   protocol/reader-m2-sources.schema.json  9c18d4b3f6f9d69fa1bfbc2652afca6d247b1f4660dce8a9afc766d041786e60
//   protocol/reader-m2-source-receipts.schema.json  ec7eb3696e653992272bd7cbf8117fa525704a73ec384e2183dbec716aa786cc
//   protocol/reader-m2-search.schema.json  05504c32457fe81ce8f5ce9f387d5e83352b8be67451c44601cfe3545e5d9972
//   protocol/reader-m2-download.schema.json  ad1dcd655280eff33ad53c099fa5a8d4a670e76306f0472243465408cf108554
//   protocol/reader-m2-reading.schema.json  fbb56ca5ca79008b89175303053b185366a23aa0f25cd58b4c8f9374418b554d
//   protocol/reader-m3-bindings.schema.json  e7619cd6fb5be91788de9609fa942b30b93cd3ec596f1184edbc42219f6a6aac
//   protocol/reader-m3-manga.schema.json  079c3b969d02a6de4ae2dcc92d8e2945b6e876af2a09b9911388474d6f38e740
//   protocol/reader-m3-speech.schema.json  2b4f58a59c1329782fa90bd271217d2187a292171577cc9cb89cac1dbc54fed4
//   protocol/reader-m3-reading-entry.schema.json  cb9f04605baf3975d109703c32da3e955aed6957d0f481757645be7a1691641e
//   protocol/reader-m4-bindings.schema.json  bb78c962b91c0a02fae8ceef042595650c739f6fc96a0f57cffedfb3b8a5c60f
//   protocol/rpc-dispatch-exceptions.json  23dc4b427e25336ab45a6556189197d2c36faccf429b1510788404cd7e631b02

import type { JsonObject } from '../reader_core.ts';

/** Every command method declared by reader-command.schema.json (272). */
export type ReaderCommandMethod =
  | "book-group.create"
  | "book-group.delete"
  | "book-group.list"
  | "book-group.update"
  | "book-highlight.create"
  | "book-highlight.delete"
  | "book-highlight.list"
  | "book-highlight.update"
  | "book.chapterReview"
  | "book.detail"
  | "book.search"
  | "book.toc"
  | "bookmark.create"
  | "bookmark.delete"
  | "bookmark.list"
  | "bookmark.operation.query"
  | "bookmark.operation.settle"
  | "bookmark.update"
  | "bookshelf.add"
  | "bookshelf.book.update"
  | "bookshelf.get"
  | "bookshelf.group.assign"
  | "bookshelf.list"
  | "bookshelf.management.mutation.apply"
  | "bookshelf.management.mutation.query"
  | "bookshelf.remove"
  | "bookshelf.removeBatch"
  | "cache.book.prefetch"
  | "cache.book.status"
  | "cache.chapter.materialization.report"
  | "cache.clear"
  | "cache.clear.operation.query"
  | "cache.clear.operation.settle"
  | "cache.download.cancel"
  | "cache.download.operation.query"
  | "cache.download.operation.settle"
  | "cache.download.pause"
  | "cache.download.resume"
  | "cache.storage.cleanup"
  | "cache.storage.cleanup.operation.query"
  | "cache.storage.cleanup.operation.settle"
  | "cache.storage.summary"
  | "change.bookSource"
  | "change.cover"
  | "chapter.content"
  | "content-edit.delete"
  | "content-edit.get"
  | "content-edit.list"
  | "content-edit.put"
  | "core.info"
  | "cover.decode.transfer"
  | "dict-rule.delete"
  | "dict-rule.list"
  | "dict-rule.put"
  | "dict-rule.query"
  | "host.complete"
  | "host.error"
  | "http-tts.build-request"
  | "http-tts.delete"
  | "http-tts.get"
  | "http-tts.import"
  | "http-tts.list"
  | "http-tts.put"
  | "import.finalize"
  | "import.parse"
  | "import.persist"
  | "import.rollback"
  | "import.transaction.query"
  | "library.package.export"
  | "library.package.inspect"
  | "library.package.restore.apply"
  | "library.package.restore.status"
  | "library.resource.restore.persist"
  | "library.resource.restore.status"
  | "local.book.positionArchive.list"
  | "local_book.catalog"
  | "local_book.chapter.content"
  | "local_book.chapter.presentation.v1"
  | "local_book.content.metrics"
  | "local_book.import"
  | "local_book.navigation.backfill.v1"
  | "local_book.original.reclaim.verify"
  | "local_book.parse"
  | "local_book.presentation.kind.v1"
  | "local_book.toc"
  | "manga.cache.classify"
  | "manga.cache.classifyBatch"
  | "manga.cache.evict"
  | "manga.cache.eviction.claim"
  | "manga.cache.eviction.complete"
  | "manga.cache.eviction.pending"
  | "manga.cache.materialization.abort"
  | "manga.cache.materialization.complete"
  | "manga.cache.materialization.prepare"
  | "manga.cache.recordRead"
  | "manga.chapter.get"
  | "manga.entry.get"
  | "manga.pages.extract"
  | "manga.pages.window"
  | "manga.resource.inspect"
  | "manga.resource.prepare"
  | "manga.retention.get"
  | "manga.retention.list"
  | "manga.retention.set"
  | "manga.session.protect"
  | "manga.session.release"
  | "manga.session.replace"
  | "manga.session.runtime"
  | "manga.sourceSwitch.commit"
  | "manga.sourceSwitch.commit.v2"
  | "manga.sourceSwitch.operation.query.v1"
  | "read-record.accumulate"
  | "read-record.accumulate-receipt"
  | "read-record.clear"
  | "read-record.create"
  | "read-record.delete"
  | "read-record.deleteByBook"
  | "read-record.list"
  | "read-record.summary"
  | "read-record.update"
  | "reader.chinese-conversion.get"
  | "reader.chinese-conversion.put"
  | "reader.location.resolve"
  | "reading.catalog.page"
  | "reading.directory.rules.apply.v2"
  | "reading.directory.rules.get.v2"
  | "reading.directory.rules.prepare.v2"
  | "reading.directory.rules.preview.v2"
  | "reading.directory.target.resolve.v2"
  | "reading.directory.view.open.v1"
  | "reading.directory.view.open.v2"
  | "reading.directory.view.page.v1"
  | "reading.directory.view.page.v2"
  | "reading.directory.view.target.resolve.v1"
  | "reading.document.window"
  | "reading.entry.prepare"
  | "reading.entry.snapshot"
  | "reading.preparation"
  | "reading.processing-settings.get"
  | "reading.processing-settings.put"
  | "reading.progress.get"
  | "reading.progress.operation.query"
  | "reading.progress.update"
  | "replace-rule.create"
  | "replace-rule.delete"
  | "replace-rule.list"
  | "replace-rule.update"
  | "replace.apply"
  | "replace.persist"
  | "replace.preview"
  | "replace.undo"
  | "replace.validate"
  | "rss-source.export"
  | "rss-source.import"
  | "rss-source.list"
  | "rss-source.put"
  | "rss.favorite.list"
  | "rss.item.read"
  | "rss.list"
  | "rss.parse"
  | "rss.refresh"
  | "rss.subscription.add"
  | "rss.subscription.create"
  | "rss.subscription.delete"
  | "rss.subscription.items"
  | "rss.subscription.list"
  | "rss.subscription.refresh"
  | "rss.subscription.update"
  | "rule-bundle.export"
  | "rule-bundle.import"
  | "rule-sub.delete"
  | "rule-sub.get"
  | "rule-sub.list"
  | "rule-sub.put"
  | "rule-sub.update.preview.v1"
  | "rules.mutation.apply"
  | "rules.mutation.query"
  | "runtime.cancel"
  | "runtime.hostSmoke"
  | "runtime.ping"
  | "runtime.setHostCapabilities"
  | "runtime.shutdown"
  | "runtime.status"
  | "runtime.storage.apply"
  | "runtime.storage.backup.create"
  | "runtime.storage.backup.restore"
  | "runtime.storage.backup.restore.status"
  | "runtime.storage.export"
  | "runtime.storage.flush"
  | "runtime.storage.restore"
  | "search-book.batch.get"
  | "search-book.delete"
  | "search-book.get"
  | "search-book.list"
  | "search-book.put"
  | "search-book.related"
  | "search-keyword.delete"
  | "search-keyword.get"
  | "search-keyword.list"
  | "search-keyword.put"
  | "search.content"
  | "search.cover"
  | "search.history.add"
  | "search.history.clear"
  | "search.history.list"
  | "source.check"
  | "source.check.ephemeral.run"
  | "source.check.report.clear"
  | "source.check.run"
  | "source.debug"
  | "source.delete"
  | "source.explore"
  | "source.exploreKinds"
  | "source.export"
  | "source.group.catalog"
  | "source.imageRequest"
  | "source.import"
  | "source.list"
  | "source.login.inspect"
  | "source.login.submit"
  | "source.supply"
  | "source.switch.commit"
  | "source.switch.finalize"
  | "source.switch.pending.list"
  | "source.switch.recover"
  | "source.switch.rollback"
  | "source.switch.transaction.query"
  | "source.update"
  | "source.update.batch"
  | "sync.backup"
  | "sync.backup.auto.decision"
  | "sync.backup.content.plan"
  | "sync.backup.restore.scope.plan"
  | "sync.backup.retention"
  | "sync.conflict.resolve"
  | "sync.merge"
  | "sync.webdav.backup.receipt.query"
  | "sync.webdav.backup.retention.skip"
  | "sync.webdav.directory.list.plan"
  | "sync.webdav.multistatus.parse"
  | "sync.webdav.plan"
  | "sync.webdav.progress.merge"
  | "sync.webdav.progress.push.plan"
  | "sync.webdav.remote-book.local-import.plan"
  | "sync.webdav.remote-book.plan"
  | "sync.webdav.remote-book.result"
  | "sync.webdav.transaction.abort"
  | "sync.webdav.transaction.advance"
  | "sync.webdav.transaction.commit"
  | "sync.webdav.transaction.resolve"
  | "sync.webdav.transaction.start"
  | "tts.chapter.plan"
  | "tts.config.get"
  | "tts.config.put"
  | "tts.queue.next"
  | "tts.queue.pause"
  | "tts.queue.play"
  | "tts.queue.prev"
  | "tts.queue.report-callback"
  | "tts.queue.report-status"
  | "tts.queue.resume"
  | "tts.queue.seek"
  | "tts.queue.set-rate"
  | "tts.queue.skip"
  | "tts.queue.status"
  | "tts.queue.stop"
  | "tts.slice"
  | "txt-toc-rule.create"
  | "txt-toc-rule.delete"
  | "txt-toc-rule.list"
  | "txt-toc-rule.preview"
  | "txt-toc-rule.update";

export const READER_COMMAND_METHODS: readonly ReaderCommandMethod[] = [
  "book-group.create",
  "book-group.delete",
  "book-group.list",
  "book-group.update",
  "book-highlight.create",
  "book-highlight.delete",
  "book-highlight.list",
  "book-highlight.update",
  "book.chapterReview",
  "book.detail",
  "book.search",
  "book.toc",
  "bookmark.create",
  "bookmark.delete",
  "bookmark.list",
  "bookmark.operation.query",
  "bookmark.operation.settle",
  "bookmark.update",
  "bookshelf.add",
  "bookshelf.book.update",
  "bookshelf.get",
  "bookshelf.group.assign",
  "bookshelf.list",
  "bookshelf.management.mutation.apply",
  "bookshelf.management.mutation.query",
  "bookshelf.remove",
  "bookshelf.removeBatch",
  "cache.book.prefetch",
  "cache.book.status",
  "cache.chapter.materialization.report",
  "cache.clear",
  "cache.clear.operation.query",
  "cache.clear.operation.settle",
  "cache.download.cancel",
  "cache.download.operation.query",
  "cache.download.operation.settle",
  "cache.download.pause",
  "cache.download.resume",
  "cache.storage.cleanup",
  "cache.storage.cleanup.operation.query",
  "cache.storage.cleanup.operation.settle",
  "cache.storage.summary",
  "change.bookSource",
  "change.cover",
  "chapter.content",
  "content-edit.delete",
  "content-edit.get",
  "content-edit.list",
  "content-edit.put",
  "core.info",
  "cover.decode.transfer",
  "dict-rule.delete",
  "dict-rule.list",
  "dict-rule.put",
  "dict-rule.query",
  "host.complete",
  "host.error",
  "http-tts.build-request",
  "http-tts.delete",
  "http-tts.get",
  "http-tts.import",
  "http-tts.list",
  "http-tts.put",
  "import.finalize",
  "import.parse",
  "import.persist",
  "import.rollback",
  "import.transaction.query",
  "library.package.export",
  "library.package.inspect",
  "library.package.restore.apply",
  "library.package.restore.status",
  "library.resource.restore.persist",
  "library.resource.restore.status",
  "local.book.positionArchive.list",
  "local_book.catalog",
  "local_book.chapter.content",
  "local_book.chapter.presentation.v1",
  "local_book.content.metrics",
  "local_book.import",
  "local_book.navigation.backfill.v1",
  "local_book.original.reclaim.verify",
  "local_book.parse",
  "local_book.presentation.kind.v1",
  "local_book.toc",
  "manga.cache.classify",
  "manga.cache.classifyBatch",
  "manga.cache.evict",
  "manga.cache.eviction.claim",
  "manga.cache.eviction.complete",
  "manga.cache.eviction.pending",
  "manga.cache.materialization.abort",
  "manga.cache.materialization.complete",
  "manga.cache.materialization.prepare",
  "manga.cache.recordRead",
  "manga.chapter.get",
  "manga.entry.get",
  "manga.pages.extract",
  "manga.pages.window",
  "manga.resource.inspect",
  "manga.resource.prepare",
  "manga.retention.get",
  "manga.retention.list",
  "manga.retention.set",
  "manga.session.protect",
  "manga.session.release",
  "manga.session.replace",
  "manga.session.runtime",
  "manga.sourceSwitch.commit",
  "manga.sourceSwitch.commit.v2",
  "manga.sourceSwitch.operation.query.v1",
  "read-record.accumulate",
  "read-record.accumulate-receipt",
  "read-record.clear",
  "read-record.create",
  "read-record.delete",
  "read-record.deleteByBook",
  "read-record.list",
  "read-record.summary",
  "read-record.update",
  "reader.chinese-conversion.get",
  "reader.chinese-conversion.put",
  "reader.location.resolve",
  "reading.catalog.page",
  "reading.directory.rules.apply.v2",
  "reading.directory.rules.get.v2",
  "reading.directory.rules.prepare.v2",
  "reading.directory.rules.preview.v2",
  "reading.directory.target.resolve.v2",
  "reading.directory.view.open.v1",
  "reading.directory.view.open.v2",
  "reading.directory.view.page.v1",
  "reading.directory.view.page.v2",
  "reading.directory.view.target.resolve.v1",
  "reading.document.window",
  "reading.entry.prepare",
  "reading.entry.snapshot",
  "reading.preparation",
  "reading.processing-settings.get",
  "reading.processing-settings.put",
  "reading.progress.get",
  "reading.progress.operation.query",
  "reading.progress.update",
  "replace-rule.create",
  "replace-rule.delete",
  "replace-rule.list",
  "replace-rule.update",
  "replace.apply",
  "replace.persist",
  "replace.preview",
  "replace.undo",
  "replace.validate",
  "rss-source.export",
  "rss-source.import",
  "rss-source.list",
  "rss-source.put",
  "rss.favorite.list",
  "rss.item.read",
  "rss.list",
  "rss.parse",
  "rss.refresh",
  "rss.subscription.add",
  "rss.subscription.create",
  "rss.subscription.delete",
  "rss.subscription.items",
  "rss.subscription.list",
  "rss.subscription.refresh",
  "rss.subscription.update",
  "rule-bundle.export",
  "rule-bundle.import",
  "rule-sub.delete",
  "rule-sub.get",
  "rule-sub.list",
  "rule-sub.put",
  "rule-sub.update.preview.v1",
  "rules.mutation.apply",
  "rules.mutation.query",
  "runtime.cancel",
  "runtime.hostSmoke",
  "runtime.ping",
  "runtime.setHostCapabilities",
  "runtime.shutdown",
  "runtime.status",
  "runtime.storage.apply",
  "runtime.storage.backup.create",
  "runtime.storage.backup.restore",
  "runtime.storage.backup.restore.status",
  "runtime.storage.export",
  "runtime.storage.flush",
  "runtime.storage.restore",
  "search-book.batch.get",
  "search-book.delete",
  "search-book.get",
  "search-book.list",
  "search-book.put",
  "search-book.related",
  "search-keyword.delete",
  "search-keyword.get",
  "search-keyword.list",
  "search-keyword.put",
  "search.content",
  "search.cover",
  "search.history.add",
  "search.history.clear",
  "search.history.list",
  "source.check",
  "source.check.ephemeral.run",
  "source.check.report.clear",
  "source.check.run",
  "source.debug",
  "source.delete",
  "source.explore",
  "source.exploreKinds",
  "source.export",
  "source.group.catalog",
  "source.imageRequest",
  "source.import",
  "source.list",
  "source.login.inspect",
  "source.login.submit",
  "source.supply",
  "source.switch.commit",
  "source.switch.finalize",
  "source.switch.pending.list",
  "source.switch.recover",
  "source.switch.rollback",
  "source.switch.transaction.query",
  "source.update",
  "source.update.batch",
  "sync.backup",
  "sync.backup.auto.decision",
  "sync.backup.content.plan",
  "sync.backup.restore.scope.plan",
  "sync.backup.retention",
  "sync.conflict.resolve",
  "sync.merge",
  "sync.webdav.backup.receipt.query",
  "sync.webdav.backup.retention.skip",
  "sync.webdav.directory.list.plan",
  "sync.webdav.multistatus.parse",
  "sync.webdav.plan",
  "sync.webdav.progress.merge",
  "sync.webdav.progress.push.plan",
  "sync.webdav.remote-book.local-import.plan",
  "sync.webdav.remote-book.plan",
  "sync.webdav.remote-book.result",
  "sync.webdav.transaction.abort",
  "sync.webdav.transaction.advance",
  "sync.webdav.transaction.commit",
  "sync.webdav.transaction.resolve",
  "sync.webdav.transaction.start",
  "tts.chapter.plan",
  "tts.config.get",
  "tts.config.put",
  "tts.queue.next",
  "tts.queue.pause",
  "tts.queue.play",
  "tts.queue.prev",
  "tts.queue.report-callback",
  "tts.queue.report-status",
  "tts.queue.resume",
  "tts.queue.seek",
  "tts.queue.set-rate",
  "tts.queue.skip",
  "tts.queue.status",
  "tts.queue.stop",
  "tts.slice",
  "txt-toc-rule.create",
  "txt-toc-rule.delete",
  "txt-toc-rule.list",
  "txt-toc-rule.preview",
  "txt-toc-rule.update",
];

/** Active callable command methods (256). */
export type ReaderActiveCommandMethod =
  | "book-group.create"
  | "book-group.delete"
  | "book-group.list"
  | "book-group.update"
  | "book-highlight.create"
  | "book-highlight.delete"
  | "book-highlight.list"
  | "book-highlight.update"
  | "book.chapterReview"
  | "book.detail"
  | "book.search"
  | "book.toc"
  | "bookmark.create"
  | "bookmark.delete"
  | "bookmark.list"
  | "bookmark.operation.query"
  | "bookmark.operation.settle"
  | "bookmark.update"
  | "bookshelf.add"
  | "bookshelf.book.update"
  | "bookshelf.get"
  | "bookshelf.group.assign"
  | "bookshelf.list"
  | "bookshelf.management.mutation.apply"
  | "bookshelf.management.mutation.query"
  | "bookshelf.remove"
  | "bookshelf.removeBatch"
  | "cache.book.prefetch"
  | "cache.book.status"
  | "cache.chapter.materialization.report"
  | "cache.clear"
  | "cache.clear.operation.query"
  | "cache.clear.operation.settle"
  | "cache.download.cancel"
  | "cache.download.operation.query"
  | "cache.download.operation.settle"
  | "cache.download.pause"
  | "cache.download.resume"
  | "cache.storage.cleanup"
  | "cache.storage.cleanup.operation.query"
  | "cache.storage.cleanup.operation.settle"
  | "cache.storage.summary"
  | "change.bookSource"
  | "change.cover"
  | "chapter.content"
  | "content-edit.delete"
  | "content-edit.get"
  | "content-edit.list"
  | "content-edit.put"
  | "core.info"
  | "cover.decode.transfer"
  | "dict-rule.delete"
  | "dict-rule.list"
  | "dict-rule.put"
  | "dict-rule.query"
  | "host.complete"
  | "host.error"
  | "http-tts.build-request"
  | "http-tts.delete"
  | "http-tts.get"
  | "http-tts.import"
  | "http-tts.list"
  | "http-tts.put"
  | "import.finalize"
  | "import.parse"
  | "import.persist"
  | "import.rollback"
  | "import.transaction.query"
  | "library.package.export"
  | "library.package.inspect"
  | "library.package.restore.apply"
  | "library.package.restore.status"
  | "library.resource.restore.persist"
  | "library.resource.restore.status"
  | "local.book.positionArchive.list"
  | "local_book.catalog"
  | "local_book.chapter.content"
  | "local_book.chapter.presentation.v1"
  | "local_book.content.metrics"
  | "local_book.import"
  | "local_book.navigation.backfill.v1"
  | "local_book.original.reclaim.verify"
  | "local_book.parse"
  | "local_book.presentation.kind.v1"
  | "local_book.toc"
  | "manga.cache.classify"
  | "manga.cache.classifyBatch"
  | "manga.cache.evict"
  | "manga.cache.eviction.claim"
  | "manga.cache.eviction.complete"
  | "manga.cache.eviction.pending"
  | "manga.cache.materialization.abort"
  | "manga.cache.materialization.complete"
  | "manga.cache.materialization.prepare"
  | "manga.cache.recordRead"
  | "manga.chapter.get"
  | "manga.entry.get"
  | "manga.pages.extract"
  | "manga.pages.window"
  | "manga.resource.inspect"
  | "manga.resource.prepare"
  | "manga.retention.get"
  | "manga.retention.list"
  | "manga.retention.set"
  | "manga.session.protect"
  | "manga.session.release"
  | "manga.session.replace"
  | "manga.session.runtime"
  | "manga.sourceSwitch.commit"
  | "manga.sourceSwitch.commit.v2"
  | "manga.sourceSwitch.operation.query.v1"
  | "read-record.accumulate"
  | "read-record.accumulate-receipt"
  | "read-record.clear"
  | "read-record.create"
  | "read-record.delete"
  | "read-record.deleteByBook"
  | "read-record.list"
  | "read-record.summary"
  | "read-record.update"
  | "reader.chinese-conversion.get"
  | "reader.chinese-conversion.put"
  | "reader.location.resolve"
  | "reading.catalog.page"
  | "reading.directory.rules.apply.v2"
  | "reading.directory.rules.get.v2"
  | "reading.directory.rules.prepare.v2"
  | "reading.directory.rules.preview.v2"
  | "reading.directory.target.resolve.v2"
  | "reading.directory.view.open.v1"
  | "reading.directory.view.open.v2"
  | "reading.directory.view.page.v1"
  | "reading.directory.view.page.v2"
  | "reading.directory.view.target.resolve.v1"
  | "reading.document.window"
  | "reading.entry.prepare"
  | "reading.entry.snapshot"
  | "reading.preparation"
  | "reading.processing-settings.get"
  | "reading.processing-settings.put"
  | "reading.progress.get"
  | "reading.progress.operation.query"
  | "reading.progress.update"
  | "replace-rule.create"
  | "replace-rule.delete"
  | "replace-rule.list"
  | "replace-rule.update"
  | "replace.apply"
  | "replace.persist"
  | "replace.preview"
  | "replace.undo"
  | "replace.validate"
  | "rule-bundle.export"
  | "rule-bundle.import"
  | "rule-sub.delete"
  | "rule-sub.get"
  | "rule-sub.list"
  | "rule-sub.put"
  | "rule-sub.update.preview.v1"
  | "rules.mutation.apply"
  | "rules.mutation.query"
  | "runtime.cancel"
  | "runtime.hostSmoke"
  | "runtime.ping"
  | "runtime.setHostCapabilities"
  | "runtime.shutdown"
  | "runtime.status"
  | "runtime.storage.apply"
  | "runtime.storage.backup.create"
  | "runtime.storage.backup.restore"
  | "runtime.storage.backup.restore.status"
  | "runtime.storage.export"
  | "runtime.storage.flush"
  | "runtime.storage.restore"
  | "search-book.batch.get"
  | "search-book.delete"
  | "search-book.get"
  | "search-book.list"
  | "search-book.put"
  | "search-book.related"
  | "search-keyword.delete"
  | "search-keyword.get"
  | "search-keyword.list"
  | "search-keyword.put"
  | "search.content"
  | "search.cover"
  | "search.history.add"
  | "search.history.clear"
  | "search.history.list"
  | "source.check"
  | "source.check.ephemeral.run"
  | "source.check.report.clear"
  | "source.check.run"
  | "source.debug"
  | "source.delete"
  | "source.explore"
  | "source.exploreKinds"
  | "source.export"
  | "source.group.catalog"
  | "source.imageRequest"
  | "source.import"
  | "source.list"
  | "source.login.inspect"
  | "source.login.submit"
  | "source.supply"
  | "source.switch.commit"
  | "source.switch.finalize"
  | "source.switch.pending.list"
  | "source.switch.recover"
  | "source.switch.rollback"
  | "source.switch.transaction.query"
  | "source.update"
  | "source.update.batch"
  | "sync.backup"
  | "sync.backup.auto.decision"
  | "sync.backup.content.plan"
  | "sync.backup.restore.scope.plan"
  | "sync.backup.retention"
  | "sync.conflict.resolve"
  | "sync.merge"
  | "sync.webdav.backup.receipt.query"
  | "sync.webdav.backup.retention.skip"
  | "sync.webdav.directory.list.plan"
  | "sync.webdav.multistatus.parse"
  | "sync.webdav.plan"
  | "sync.webdav.progress.merge"
  | "sync.webdav.progress.push.plan"
  | "sync.webdav.remote-book.local-import.plan"
  | "sync.webdav.remote-book.plan"
  | "sync.webdav.remote-book.result"
  | "sync.webdav.transaction.abort"
  | "sync.webdav.transaction.advance"
  | "sync.webdav.transaction.commit"
  | "sync.webdav.transaction.resolve"
  | "sync.webdav.transaction.start"
  | "tts.chapter.plan"
  | "tts.config.get"
  | "tts.config.put"
  | "tts.queue.next"
  | "tts.queue.pause"
  | "tts.queue.play"
  | "tts.queue.prev"
  | "tts.queue.report-callback"
  | "tts.queue.report-status"
  | "tts.queue.resume"
  | "tts.queue.seek"
  | "tts.queue.set-rate"
  | "tts.queue.skip"
  | "tts.queue.status"
  | "tts.queue.stop"
  | "tts.slice"
  | "txt-toc-rule.create"
  | "txt-toc-rule.delete"
  | "txt-toc-rule.list"
  | "txt-toc-rule.preview"
  | "txt-toc-rule.update";

export const READER_ACTIVE_COMMAND_METHODS: readonly ReaderActiveCommandMethod[] = [
  "book-group.create",
  "book-group.delete",
  "book-group.list",
  "book-group.update",
  "book-highlight.create",
  "book-highlight.delete",
  "book-highlight.list",
  "book-highlight.update",
  "book.chapterReview",
  "book.detail",
  "book.search",
  "book.toc",
  "bookmark.create",
  "bookmark.delete",
  "bookmark.list",
  "bookmark.operation.query",
  "bookmark.operation.settle",
  "bookmark.update",
  "bookshelf.add",
  "bookshelf.book.update",
  "bookshelf.get",
  "bookshelf.group.assign",
  "bookshelf.list",
  "bookshelf.management.mutation.apply",
  "bookshelf.management.mutation.query",
  "bookshelf.remove",
  "bookshelf.removeBatch",
  "cache.book.prefetch",
  "cache.book.status",
  "cache.chapter.materialization.report",
  "cache.clear",
  "cache.clear.operation.query",
  "cache.clear.operation.settle",
  "cache.download.cancel",
  "cache.download.operation.query",
  "cache.download.operation.settle",
  "cache.download.pause",
  "cache.download.resume",
  "cache.storage.cleanup",
  "cache.storage.cleanup.operation.query",
  "cache.storage.cleanup.operation.settle",
  "cache.storage.summary",
  "change.bookSource",
  "change.cover",
  "chapter.content",
  "content-edit.delete",
  "content-edit.get",
  "content-edit.list",
  "content-edit.put",
  "core.info",
  "cover.decode.transfer",
  "dict-rule.delete",
  "dict-rule.list",
  "dict-rule.put",
  "dict-rule.query",
  "host.complete",
  "host.error",
  "http-tts.build-request",
  "http-tts.delete",
  "http-tts.get",
  "http-tts.import",
  "http-tts.list",
  "http-tts.put",
  "import.finalize",
  "import.parse",
  "import.persist",
  "import.rollback",
  "import.transaction.query",
  "library.package.export",
  "library.package.inspect",
  "library.package.restore.apply",
  "library.package.restore.status",
  "library.resource.restore.persist",
  "library.resource.restore.status",
  "local.book.positionArchive.list",
  "local_book.catalog",
  "local_book.chapter.content",
  "local_book.chapter.presentation.v1",
  "local_book.content.metrics",
  "local_book.import",
  "local_book.navigation.backfill.v1",
  "local_book.original.reclaim.verify",
  "local_book.parse",
  "local_book.presentation.kind.v1",
  "local_book.toc",
  "manga.cache.classify",
  "manga.cache.classifyBatch",
  "manga.cache.evict",
  "manga.cache.eviction.claim",
  "manga.cache.eviction.complete",
  "manga.cache.eviction.pending",
  "manga.cache.materialization.abort",
  "manga.cache.materialization.complete",
  "manga.cache.materialization.prepare",
  "manga.cache.recordRead",
  "manga.chapter.get",
  "manga.entry.get",
  "manga.pages.extract",
  "manga.pages.window",
  "manga.resource.inspect",
  "manga.resource.prepare",
  "manga.retention.get",
  "manga.retention.list",
  "manga.retention.set",
  "manga.session.protect",
  "manga.session.release",
  "manga.session.replace",
  "manga.session.runtime",
  "manga.sourceSwitch.commit",
  "manga.sourceSwitch.commit.v2",
  "manga.sourceSwitch.operation.query.v1",
  "read-record.accumulate",
  "read-record.accumulate-receipt",
  "read-record.clear",
  "read-record.create",
  "read-record.delete",
  "read-record.deleteByBook",
  "read-record.list",
  "read-record.summary",
  "read-record.update",
  "reader.chinese-conversion.get",
  "reader.chinese-conversion.put",
  "reader.location.resolve",
  "reading.catalog.page",
  "reading.directory.rules.apply.v2",
  "reading.directory.rules.get.v2",
  "reading.directory.rules.prepare.v2",
  "reading.directory.rules.preview.v2",
  "reading.directory.target.resolve.v2",
  "reading.directory.view.open.v1",
  "reading.directory.view.open.v2",
  "reading.directory.view.page.v1",
  "reading.directory.view.page.v2",
  "reading.directory.view.target.resolve.v1",
  "reading.document.window",
  "reading.entry.prepare",
  "reading.entry.snapshot",
  "reading.preparation",
  "reading.processing-settings.get",
  "reading.processing-settings.put",
  "reading.progress.get",
  "reading.progress.operation.query",
  "reading.progress.update",
  "replace-rule.create",
  "replace-rule.delete",
  "replace-rule.list",
  "replace-rule.update",
  "replace.apply",
  "replace.persist",
  "replace.preview",
  "replace.undo",
  "replace.validate",
  "rule-bundle.export",
  "rule-bundle.import",
  "rule-sub.delete",
  "rule-sub.get",
  "rule-sub.list",
  "rule-sub.put",
  "rule-sub.update.preview.v1",
  "rules.mutation.apply",
  "rules.mutation.query",
  "runtime.cancel",
  "runtime.hostSmoke",
  "runtime.ping",
  "runtime.setHostCapabilities",
  "runtime.shutdown",
  "runtime.status",
  "runtime.storage.apply",
  "runtime.storage.backup.create",
  "runtime.storage.backup.restore",
  "runtime.storage.backup.restore.status",
  "runtime.storage.export",
  "runtime.storage.flush",
  "runtime.storage.restore",
  "search-book.batch.get",
  "search-book.delete",
  "search-book.get",
  "search-book.list",
  "search-book.put",
  "search-book.related",
  "search-keyword.delete",
  "search-keyword.get",
  "search-keyword.list",
  "search-keyword.put",
  "search.content",
  "search.cover",
  "search.history.add",
  "search.history.clear",
  "search.history.list",
  "source.check",
  "source.check.ephemeral.run",
  "source.check.report.clear",
  "source.check.run",
  "source.debug",
  "source.delete",
  "source.explore",
  "source.exploreKinds",
  "source.export",
  "source.group.catalog",
  "source.imageRequest",
  "source.import",
  "source.list",
  "source.login.inspect",
  "source.login.submit",
  "source.supply",
  "source.switch.commit",
  "source.switch.finalize",
  "source.switch.pending.list",
  "source.switch.recover",
  "source.switch.rollback",
  "source.switch.transaction.query",
  "source.update",
  "source.update.batch",
  "sync.backup",
  "sync.backup.auto.decision",
  "sync.backup.content.plan",
  "sync.backup.restore.scope.plan",
  "sync.backup.retention",
  "sync.conflict.resolve",
  "sync.merge",
  "sync.webdav.backup.receipt.query",
  "sync.webdav.backup.retention.skip",
  "sync.webdav.directory.list.plan",
  "sync.webdav.multistatus.parse",
  "sync.webdav.plan",
  "sync.webdav.progress.merge",
  "sync.webdav.progress.push.plan",
  "sync.webdav.remote-book.local-import.plan",
  "sync.webdav.remote-book.plan",
  "sync.webdav.remote-book.result",
  "sync.webdav.transaction.abort",
  "sync.webdav.transaction.advance",
  "sync.webdav.transaction.commit",
  "sync.webdav.transaction.resolve",
  "sync.webdav.transaction.start",
  "tts.chapter.plan",
  "tts.config.get",
  "tts.config.put",
  "tts.queue.next",
  "tts.queue.pause",
  "tts.queue.play",
  "tts.queue.prev",
  "tts.queue.report-callback",
  "tts.queue.report-status",
  "tts.queue.resume",
  "tts.queue.seek",
  "tts.queue.set-rate",
  "tts.queue.skip",
  "tts.queue.status",
  "tts.queue.stop",
  "tts.slice",
  "txt-toc-rule.create",
  "txt-toc-rule.delete",
  "txt-toc-rule.list",
  "txt-toc-rule.preview",
  "txt-toc-rule.update",
];

/** Retired historical-decode-only RSS command methods (16); Core dispatch returns UnknownMethod. */
export type ReaderRetiredRssCommandMethod =
  | "rss-source.export"
  | "rss-source.import"
  | "rss-source.list"
  | "rss-source.put"
  | "rss.favorite.list"
  | "rss.item.read"
  | "rss.list"
  | "rss.parse"
  | "rss.refresh"
  | "rss.subscription.add"
  | "rss.subscription.create"
  | "rss.subscription.delete"
  | "rss.subscription.items"
  | "rss.subscription.list"
  | "rss.subscription.refresh"
  | "rss.subscription.update";

export const READER_RETIRED_RSS_COMMAND_METHODS: readonly ReaderRetiredRssCommandMethod[] = [
  "rss-source.export",
  "rss-source.import",
  "rss-source.list",
  "rss-source.put",
  "rss.favorite.list",
  "rss.item.read",
  "rss.list",
  "rss.parse",
  "rss.refresh",
  "rss.subscription.add",
  "rss.subscription.create",
  "rss.subscription.delete",
  "rss.subscription.items",
  "rss.subscription.list",
  "rss.subscription.refresh",
  "rss.subscription.update",
];

/** Host capabilities declared by reader-command.schema.json (19). */
export type ReaderHostCapability =
  | "browser.interactive"
  | "cache.get"
  | "cache.put"
  | "captcha.verify"
  | "cookie.get"
  | "cookie.set"
  | "file.read"
  | "file.write"
  | "host.smoke.echo"
  | "http.execute"
  | "log.emit"
  | "manga.resource.transfer"
  | "media.download"
  | "persistence.get"
  | "persistence.put"
  | "source.action"
  | "system.info"
  | "time.now"
  | "webview.evaluateJavaScript";

export const READER_HOST_CAPABILITIES: readonly ReaderHostCapability[] = [
  "browser.interactive",
  "cache.get",
  "cache.put",
  "captcha.verify",
  "cookie.get",
  "cookie.set",
  "file.read",
  "file.write",
  "host.smoke.echo",
  "http.execute",
  "log.emit",
  "manga.resource.transfer",
  "media.download",
  "persistence.get",
  "persistence.put",
  "source.action",
  "system.info",
  "time.now",
  "webview.evaluateJavaScript",
];

/** ErrorCode vocabulary from reader-event.schema.json (11). */
export type ReaderErrorCode =
  | "BOOK_ALREADY_ON_SHELF"
  | "BUSY"
  | "CANCELLED"
  | "INTERNAL"
  | "INVALID_MESSAGE"
  | "INVALID_PARAMS"
  | "INVALID_PROTOCOL_VERSION"
  | "RESOURCE_EXHAUSTED"
  | "TIMEOUT"
  | "TRANSACTION_PENDING"
  | "UNKNOWN_METHOD";

export const READER_ERROR_CODES: readonly ReaderErrorCode[] = [
  "BOOK_ALREADY_ON_SHELF",
  "BUSY",
  "CANCELLED",
  "INTERNAL",
  "INVALID_MESSAGE",
  "INVALID_PARAMS",
  "INVALID_PROTOCOL_VERSION",
  "RESOURCE_EXHAUSTED",
  "TIMEOUT",
  "TRANSACTION_PENDING",
  "UNKNOWN_METHOD",
];

/** Event kinds declared by reader-event.schema.json (4). */
export type ReaderEventKind =
  | "result"
  | "error"
  | "host.request"
  | "update";

export const READER_EVENT_KINDS: readonly ReaderEventKind[] = [
  "result",
  "error",
  "host.request",
  "update",
];

/** Kinds of non-terminal command updates. */
export type ReaderUpdateKind =
  | "bookChanged"
  | "downloadProgress"
  | "sourceChanged";

export const READER_UPDATE_KINDS: readonly ReaderUpdateKind[] = [
  "bookChanged",
  "downloadProgress",
  "sourceChanged",
];

/** Advertised feature-gate names (x-reader-core-v1-capabilities). */
export const READER_ADVERTISED_CAPABILITIES: readonly string[] = [
  "core.info",
  "runtime.ping",
  "runtime.hostSmoke",
  "runtime.cancel",
  "runtime.status",
  "runtime.storage.restore",
  "runtime.storage.flush",
  "runtime.storage.export",
  "runtime.storage.apply",
  "runtime.shutdown",
  "runtime.setHostCapabilities",
  "host.complete",
  "host.error",
  "manga.chapter.v1",
  "manga.resource.prepare.v1",
  "manga.offline.v1",
  "manga.entry.v1",
  "manga.sourceSwitch.receipt.v1",
  "host.bus.v1",
  "http.execute",
  "runtime.config.v1",
  "remote.reading.v1",
  "sync.v1",
  "local_book.v1",
  "bookshelf.v1",
  "search.content.cursor.v1",
  "chapter.content.cacheOnly.v1",
  "reading.document.window.v1",
  "reading.progress.compareAndSet.v1",
  "reading.progress.sourceFinalizeReceipt.v1",
  "reading.catalog.page.v1",
  "reading.directory.view.v1",
  "reading.directory.view.v2",
  "local_book.navigation.v1",
  "bookshelf.pageProjection.v1",
  "bookshelf.anchorPage.v1",
  "bookshelf.contentKindFilter.v1",
  "reading.preparation.v1",
  "reading.entry.prepare.v1",
  "reading.entry.localImageStyle.v1",
  "reading.entry.snapshot.v1",
  "reading.entry.firstFrame.v1",
  "reading.entry.snapshot.window.v1",
  "source.supply.v1",
  "source.list.byId.v1",
  "source.check.mode.v1",
  "host.http.timeout.v1",
  "source.check.report.v1",
  "source.check.report.v2",
  "rules.mutation.exact.v1",
  "rules.mutation.subscription.v1",
  "rules.mutation.conversion.v1",
  "bookshelf.managementMutation.v1",
  "rules.mutation.source-management.v1",
  "source.group.metadata.v1",
  "rules.mutation.source-groups.v1",
  "bookshelf.removalMutation.v1",
  "rules.mutation.directory-rules.v1",
  "library.metadataRestore.status.v1",
  "library.metadataRestore.apply.v1",
  "library.metadataExport.v1",
  "library.metadataInspect.v1",
  "sync.webdav.restoreSelection.v1",
  "local_book.originalExpectation.v1",
  "library.resourceBundle.v1",
  "library.resourceRestore.v1",
  "runtime.storage.backup.create",
  "runtime.storage.backup.restore",
  "source.check.keyword_override.v1",
  "source.check.ephemeral.v1",
  "source.check.report.clear.v1",
  "source.import.conditional.v1",
  "source.list.summary.v1",
  "cache.storage.cleanup.operation.v1",
  "book.search.page-receipt.v1",
  "cover.decode.transfer.v1",
];

/** Method -> result data $ref name, from x-reader-core-v1-result-data-defs. */
export const READER_RESULT_DATA_DEFS: Readonly<Record<string, string>> = {
  "book-highlight.create": "BookHighlightCreateData",
  "book-highlight.list": "BookHighlightListData",
  "book-highlight.update": "BookHighlightUpdateData",
  "bookmark.create": "BookmarkCreateData",
  "bookmark.delete": "BookmarkDeleteData",
  "bookmark.list": "BookmarkListData",
  "bookmark.operation.query": "BookmarkOperationQueryData",
  "bookmark.operation.settle": "BookmarkOperationReceipt",
  "bookmark.update": "BookmarkUpdateData",
  "bookshelf.add": "BookshelfAddData",
  "bookshelf.book.update": "BookshelfBookUpdateData",
  "bookshelf.get": "BookshelfGetData",
  "bookshelf.list": "BookshelfListData",
  "bookshelf.management.mutation.apply": "BookshelfManagementReceipt",
  "bookshelf.management.mutation.query": "BookshelfManagementQueryData",
  "bookshelf.remove": "BookshelfRemoveData",
  "bookshelf.removeBatch": "BookshelfRemoveBatchData",
  "cache.book.prefetch": "CacheBookPrefetchData",
  "cache.book.status": "CacheBookStatusData",
  "cache.chapter.materialization.report": "CacheChapterMaterializationReportData",
  "cache.clear": "CacheClearData",
  "cache.clear.operation.query": "CacheClearOperationQueryData",
  "cache.clear.operation.settle": "CacheClearOperationReceipt",
  "cache.download.cancel": "CacheDownloadTaskResult",
  "cache.download.operation.query": "DownloadOperationQueryData",
  "cache.download.operation.settle": "DownloadOperationReceipt",
  "cache.download.pause": "CacheDownloadTaskResult",
  "cache.download.resume": "CacheDownloadTaskResult",
  "cache.storage.cleanup": "CacheStorageData",
  "cache.storage.cleanup.operation.query": "CacheStorageCleanupOperationReceipt",
  "cache.storage.cleanup.operation.settle": "CacheStorageCleanupOperationReceipt",
  "cache.storage.summary": "CacheStorageData",
  "change.bookSource": "ChangeBookSourceData",
  "change.cover": "ChangeCoverData",
  "chapter.content": "ChapterContentData",
  "core.info": "CoreInfoData",
  "cover.decode.transfer": "CoverDecodeTransferData",
  "import.transaction.query": "ImportTransactionQueryData",
  "library.package.export": "LibraryPackageExportData",
  "library.package.inspect": "LibraryPackageInspectData",
  "library.package.restore.apply": "LibraryPackageRestoreApplyData",
  "library.package.restore.status": "LibraryPackageRestoreStatusData",
  "library.resource.restore.persist": "LibraryResourceRestoreData",
  "library.resource.restore.status": "LibraryResourceRestoreData",
  "local.book.positionArchive.list": "LocalBookPositionArchiveListData",
  "local_book.chapter.content": "LocalBookChapterContentData",
  "local_book.chapter.presentation.v1": "LocalBookChapterPresentationData",
  "local_book.content.metrics": "LocalBookContentMetricsData",
  "local_book.navigation.backfill.v1": "LocalBookNavigationBackfillData",
  "local_book.presentation.kind.v1": "LocalBookPresentationKindData",
  "local_book.toc": "LocalBookTocData",
  "manga.cache.classify": "MangaCacheClassifyResult",
  "manga.cache.classifyBatch": "MangaCacheClassifyBatchResult",
  "manga.cache.evict": "MangaCacheEvictResult",
  "manga.cache.eviction.claim": "MangaCacheEvictionClaimResult",
  "manga.cache.eviction.complete": "MangaCacheEvictionCompleteResult",
  "manga.cache.eviction.pending": "MangaCacheEvictionPendingResult",
  "manga.cache.materialization.abort": "MangaCacheMaterializationAbortResult",
  "manga.cache.materialization.complete": "MangaCacheMaterializationCompleteResult",
  "manga.cache.materialization.prepare": "MangaCacheMaterializationPrepareResult",
  "manga.cache.recordRead": "MangaCacheRecordReadResult",
  "manga.chapter.get": "MangaChapterData",
  "manga.entry.get": "MangaEntryData",
  "manga.pages.window": "MangaChapterWindow",
  "manga.resource.inspect": "MangaResourceInspectData",
  "manga.resource.prepare": "MangaResourcePrepareData",
  "manga.retention.get": "MangaRetentionSetResult",
  "manga.retention.list": "MangaRetentionListResult",
  "manga.retention.set": "MangaRetentionSetResult",
  "manga.session.protect": "MangaSessionProtectResult",
  "manga.session.release": "MangaSessionReleaseResult",
  "manga.session.replace": "MangaSessionReplaceResult",
  "manga.session.runtime": "MangaSessionRuntimeResult",
  "manga.sourceSwitch.commit": "MangaSourceSwitchData",
  "manga.sourceSwitch.commit.v2": "MangaSourceSwitchOperationReceipt",
  "manga.sourceSwitch.operation.query.v1": "MangaSourceSwitchOperationQueryData",
  "read-record.accumulate": "ReadRecordAccumulateData",
  "read-record.accumulate-receipt": "ReadRecordAccumulateReceiptData",
  "read-record.clear": "ReadRecordClearData",
  "read-record.create": "ReadRecordCreateData",
  "read-record.delete": "ReadRecordDeleteData",
  "read-record.deleteByBook": "ReadRecordDeleteByBookData",
  "read-record.list": "ReadRecordListData",
  "read-record.summary": "ReadRecordSummaryData",
  "read-record.update": "ReadRecordUpdateData",
  "reading.directory.rules.apply.v2": "DirectoryRulesDataV2",
  "reading.directory.rules.get.v2": "DirectoryRulesDataV2",
  "reading.directory.rules.prepare.v2": "DirectoryRulesDataV2",
  "reading.directory.rules.preview.v2": "DirectoryRulesDataV2",
  "reading.directory.target.resolve.v2": "DirectoryTargetResolveDataV2",
  "reading.directory.view.open.v1": "DirectoryViewOpenData",
  "reading.directory.view.open.v2": "DirectoryViewOpenDataV2",
  "reading.directory.view.page.v1": "DirectoryViewPageData",
  "reading.directory.view.page.v2": "DirectoryViewPageDataV2",
  "reading.directory.view.target.resolve.v1": "DirectoryViewTargetResolveData",
  "reading.progress.get": "ReadingProgressGetData",
  "reading.progress.operation.query": "ReadingProgressOperationQueryData",
  "reading.progress.update": "ReadingProgressUpdateData",
  "replace.apply": "ReplaceApplyData",
  "replace.persist": "ReplacePersistData",
  "replace.preview": "ReplacePreviewData",
  "replace.undo": "ReplaceUndoData",
  "replace.validate": "ReplaceValidateData",
  "rules.mutation.apply": "RulesMutationReceipt",
  "rules.mutation.query": "RulesMutationQueryData",
  "runtime.setHostCapabilities": "RuntimeSetHostCapabilitiesData",
  "runtime.status": "RuntimeStatusData",
  "runtime.storage.backup.create": "RuntimeStorageBackupCreateData",
  "runtime.storage.backup.restore": "RuntimeStorageBackupRestoreData",
  "runtime.storage.backup.restore.status": "RuntimeStorageBackupRestoreStatusData",
  "search-book.batch.get": "SearchBookBatchGetData",
  "search-book.related": "SearchBookRelatedData",
  "search.content": "SearchContentData",
  "search.cover": "SearchCoverData",
  "source.check.ephemeral.run": "SourceCheckResultData",
  "source.check.report.clear": "SourceCheckReportClearData",
  "source.check.run": "SourceCheckResultData",
  "source.group.catalog": "SourceGroupCatalogData",
  "source.login.inspect": "SourceLoginInspectData",
  "source.login.submit": "SourceLoginSubmitData",
  "source.switch.commit": "SourceSwitchCommitData",
  "source.switch.finalize": "SourceSwitchFinalizeData",
  "source.switch.pending.list": "SourceSwitchPendingListData",
  "source.switch.recover": "SourceSwitchRecoverData",
  "source.switch.rollback": "SourceSwitchRollbackData",
  "source.switch.transaction.query": "SourceSwitchTransactionQueryData",
  "sync.backup.auto.decision": "SyncBackupAutoDecisionData",
  "sync.backup.content.plan": "SyncBackupContentPlanData",
  "sync.backup.restore.scope.plan": "SyncBackupRestoreScopePlanData",
  "sync.webdav.backup.receipt.query": "SyncWebDavBackupReceiptData",
  "sync.webdav.backup.retention.skip": "SyncWebDavBackupReceiptData",
  "sync.webdav.directory.list.plan": "SyncWebDavDirectoryListPlanData",
  "sync.webdav.multistatus.parse": "SyncWebDavMultistatusParseData",
  "sync.webdav.progress.merge": "SyncWebDavProgressMergeData",
  "sync.webdav.progress.push.plan": "SyncWebDavProgressPushPlanData",
  "sync.webdav.remote-book.local-import.plan": "SyncWebDavRemoteBookLocalImportPlanData",
  "sync.webdav.remote-book.plan": "SyncWebDavRemoteBookPlanData",
  "sync.webdav.remote-book.result": "SyncWebDavRemoteBookResultData",
  "sync.webdav.transaction.abort": "SyncWebDavTransactionData",
  "sync.webdav.transaction.advance": "SyncWebDavTransactionData",
  "sync.webdav.transaction.commit": "SyncWebDavTransactionData",
  "sync.webdav.transaction.resolve": "SyncWebDavTransactionData",
  "sync.webdav.transaction.start": "SyncWebDavTransactionData",
};

/** Structured Core error carried by `error` events. */
export interface ReaderCoreError {
  readonly code: ReaderErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly details?: JsonObject | null;
}

/** Command envelope for Core RPC dispatch. */
export interface ReaderCommandEnvelope {
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly method: ReaderCommandMethod;
  readonly params?: JsonObject | null;
}

/** Event envelopes from reader-event.schema.json. */
export interface ReaderResultEvent {
  readonly deliveryId?: number | null;
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: 'result';
  readonly data: JsonObject;
}

export interface ReaderErrorEvent {
  readonly deliveryId?: number | null;
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: 'error';
  readonly error: ReaderCoreError;
}

export interface ReaderHostRequestEvent {
  readonly deliveryId?: number | null;
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: 'host.request';
  readonly operationId: number;
  readonly capability: ReaderHostCapability;
  readonly params: JsonObject;
}

export interface ReaderUpdateEvent {
  readonly deliveryId?: number | null;
  readonly protocolVersion: number;
  readonly requestId: number;
  readonly type: 'update';
  readonly kind: ReaderUpdateKind;
  readonly data: JsonObject;
}

export type ReaderEventEnvelope = ReaderResultEvent | ReaderErrorEvent | ReaderHostRequestEvent | ReaderUpdateEvent;

/** Storage format selection for a fresh runtime directory. */
export type ReaderFreshStorageFormat =
  | "library47"
  | "library48"
  | "library49"
  | "library50";

export const READER_FRESH_STORAGE_FORMATS: readonly ReaderFreshStorageFormat[] = [
  "library47",
  "library48",
  "library49",
  "library50",
];

export interface ReaderStorageMigration {
  readonly sourceSchemaVersion: number;
  readonly targetSchemaVersion: number;
}

/** Runtime config (reader-runtime-config.schema.json). */
export interface ReaderRuntimeConfig {
  readonly dataDirectory?: string | null;
  readonly cacheDirectory?: string | null;
  readonly storageMigration?: ReaderStorageMigration | null;
  readonly freshStorageFormat?: ReaderFreshStorageFormat | null;
}

/** Host capability -> params def name, from HostRequestEvent. */
export const READER_HOST_PARAMS_DEFS: Readonly<Record<string, string>> = {
  "browser.interactive": "HostBrowserInteractiveRequest",
  "cache.get": "HostCacheGetRequest",
  "cache.put": "HostCachePutRequest",
  "captcha.verify": "HostCaptchaVerifyRequest",
  "cookie.get": "HostCookieGetRequest",
  "cookie.set": "HostCookieSetRequest",
  "file.read": "HostFileReadRequest",
  "file.write": "HostFileWriteRequest",
  "log.emit": "HostLogEmitRequest",
  "manga.resource.transfer": "MangaResourceTransferParams",
  "persistence.get": "HostPersistenceGetRequest",
  "persistence.put": "HostPersistencePutRequest",
  "source.action": "HostSourceActionRequest",
  "system.info": "HostSystemInfoRequest",
  "time.now": "HostTimeNowRequest",
  "webview.evaluateJavaScript": "HostWebViewEvaluateJavaScriptRequest",
};
