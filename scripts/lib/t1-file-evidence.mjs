// Node also emits an aggregate summary without a file. Only credit a worker
// whose own test cases passed, independent of stdout and the selection plan.
export default async function* passingFiles(events) {
  for await (const { type, data } of events) {
    if (type === 'test:summary' && data.file && data.counts.passed > 0) {
      yield JSON.stringify(data.file) + '\n';
    }
  }
}
