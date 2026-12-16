// Node's file-less aggregate can include a synthetic pass for an empty file.
// Only worker summaries identify the tests that ran in each selected file.
export default async function* fileEvidence(events) {
  for await (const { type, data } of events) {
    if (type === 'test:summary' && data.file) {
      yield JSON.stringify({ file: data.file, counts: data.counts }) + '\n';
    }
  }
}
