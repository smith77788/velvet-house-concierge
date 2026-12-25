type ReadReceipt = {
  isSuccess: boolean;
  isError: boolean;
  isFetching: boolean;
  isPlaceholderData: boolean;
  fetchStatus: "idle" | "fetching" | "paused";
  data?: unknown;
};

export type DirectoryReadState =
  "pending-search" | "paused" | "error" | "loading" | "checking" | "ready";

// An empty result is a claim about a successful, settled read of this search,
// never about an offline, loading, stale or failed receipt.
export function directoryReadState(
  receipt: ReadReceipt,
  searchSettled: boolean,
): DirectoryReadState {
  if (!searchSettled) return "pending-search";
  if (receipt.fetchStatus === "paused") return "paused";
  if (receipt.isError) return "error";
  if (receipt.isFetching || receipt.fetchStatus === "fetching" || receipt.isPlaceholderData)
    return receipt.data ? "checking" : "loading";
  if (!receipt.isSuccess || receipt.fetchStatus !== "idle") return "loading";
  const data = receipt.data as { pages?: unknown; pageParams?: unknown } | undefined;
  const pages = data?.pages;
  const offsets = data?.pageParams;
  return Array.isArray(pages) &&
    Array.isArray(offsets) &&
    pages.length > 0 &&
    offsets.length === pages.length &&
    pages.every((page, i) => validDirectoryPage(page, offsets[i]))
    ? "ready"
    : "error";
}

export function validDirectoryPage(page: unknown, offset: number): boolean {
  if (!page || typeof page !== "object" || !Number.isSafeInteger(offset) || offset < 0)
    return false;
  const { rows, total } = page as { rows?: unknown; total?: unknown };
  return (
    Array.isArray(rows) &&
    typeof total === "number" &&
    Number.isSafeInteger(total) &&
    (rows.length === 0 ? total === 0 : total >= offset + rows.length)
  );
}
