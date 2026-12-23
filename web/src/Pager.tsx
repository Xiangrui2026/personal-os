import { ChevronLeft, ChevronRight } from "lucide-react";

export function paginate<T>(
  items: T[],
  requested: number,
  change: (n: number) => void,
  size = 12,
) {
  const pages = Math.ceil(items.length / size);
  const page = Math.max(0, Math.min(requested, pages - 1));
  return {
    items: items.slice(page * size, (page + 1) * size),
    controls: pages > 1 && (
      <nav className="card-pages" aria-label="分页">
        <button
          className="btn"
          aria-label="上一页"
          disabled={!page}
          onClick={() => change(page - 1)}
        >
          <ChevronLeft />
        </button>
        <span aria-live="polite">
          第 {page + 1} / {pages} 页 · 共 {items.length} 项
        </span>
        <button
          className="btn"
          aria-label="下一页"
          disabled={page + 1 >= pages}
          onClick={() => change(page + 1)}
        >
          <ChevronRight />
        </button>
      </nav>
    ),
  };
}
