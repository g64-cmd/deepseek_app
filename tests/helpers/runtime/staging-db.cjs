const runtime = { sessions: [], updates: 0 }
exports.runtime = runtime
exports.openDB = async () => ({
  transaction() {
    const cursor = (index) =>
      index >= runtime.sessions.length
        ? null
        : {
            value: structuredClone(runtime.sessions[index]),
            async update(value) {
              runtime.sessions[index] = value
              runtime.updates++
            },
            async continue() {
              return cursor(index + 1)
            },
          }
    return { store: { openCursor: async () => cursor(0) }, done: Promise.resolve() }
  },
})
