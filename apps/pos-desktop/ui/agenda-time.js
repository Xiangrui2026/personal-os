(() => {
  function merge(intervals) {
    const merged = [];
    for (const [start, end] of [...intervals].sort((left, right) => left[0] - right[0])) {
      if (start >= end) continue;
      const last = merged.at(-1);
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    return merged;
  }

  const minutes = ([start, end]) => (end - start) / 60000;
  const total = intervals => merge(intervals).reduce((sum, interval) => sum + minutes(interval), 0);
  const clip = ([start, end], [lower, upper]) => [Math.max(start, lower), Math.min(end, upper)];

  function project(windows, blocks) {
    return merge(windows).map(window => {
      const limits = new Set(window);
      const occupied = blocks.map(block => ({ kind: block.kind, interval: clip(block.interval, window) }))
        .filter(({interval: [start, end]}) => start < end);
      for (const {interval} of occupied) for (const edge of interval) limits.add(edge);
      const edges = [...limits].sort((a, b) => a - b);
      const segments = [];
      for (let index = 1; index < edges.length; index++) {
        const start = edges[index - 1], end = edges[index];
        const hits = occupied.filter(({interval}) => interval[0] <= start && end <= interval[1]);
        const kind = hits.length > 1 ? 'overlap' : hits[0]?.kind ?? 'free';
        const last = segments.at(-1);
        if (last?.kind === kind) last.interval[1] = end;
        else segments.push({kind, interval: [start, end]});
      }
      const gaps = segments.filter(segment => segment.kind === 'free').map(segment => segment.interval);
      return {window, segments, gaps};
    });
  }

  window.PosAgendaTime = {minutes, total, clip, project};
})();
