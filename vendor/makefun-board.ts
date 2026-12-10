// Local stand-in for the kit's vendor/makefun-board.ts.
// IMPORTANT: before submitting, replace this file with the unmodified
// vendor/makefun-board.ts from the official make.fun kit for
// token-radar-01 and re-run main.ts so dossier.json is produced by the
// kit's own code. This shim only mirrors the documented purpose:
// turn board rows into a dossier object.
export interface BoardRowLike {
  rank: number;
  slug: string;
  name: string;
  category: string;
  tvlUsd: number;
  impliedFdvUsd: number;
  score: number;
}

export function makeDossier(rows: BoardRowLike[], meta: Record<string, unknown>) {
  return {
    schema: "token-radar/dossier/v1-local-shim",
    generatedBy: "vendor/makefun-board.ts (local shim - replace with kit file before submit)",
    meta,
    rowCount: rows.length,
    totalTvlUsd: rows.reduce((a, r) => a + r.tvlUsd, 0),
    totalImpliedFdvUsd: rows.reduce((a, r) => a + r.impliedFdvUsd, 0),
    top: rows.slice(0, 10).map((r) => ({
      rank: r.rank, slug: r.slug, name: r.name, category: r.category,
      tvlUsd: r.tvlUsd, impliedFdvUsd: r.impliedFdvUsd, score: r.score,
    })),
    slugs: rows.map((r) => r.slug),
  };
}
