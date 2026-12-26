function decodeSegment(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function pageSegments(pathname: string) {
  // Next can present a segment prefetch with the final .rsc already stripped.
  const pagePath = pathname
    .replace(/\.segments\/.+\.segment(?:\.rsc)?$/u, "")
    .replace(/\.rsc$/u, "")
    .replace(/\/$/u, "");
  return pagePath.slice(1).split("/");
}

export function isFinancingQuestionEntry(pathname: string) {
  const segments = pageSegments(pathname);
  const [first, second, third] = segments.map(decodeSegment);
  return (
    segments.length === 3 &&
    first === "equity" &&
    second === "simulator" &&
    third === "question"
  );
}

export function isAgentWorkspaceEntry({
  pathname,
  searchParams,
}: {
  pathname: string;
  searchParams: URLSearchParams;
}) {
  const segments = pageSegments(pathname);
  const [first, second] = segments.slice(0, 2).map(decodeSegment);
  if (segments.length === 1)
    return first === "agent-history" || first === "inbox";
  if (second === "findings") return segments.length <= 3;
  return (
    segments.length === 3 &&
    first === "compliance" &&
    second === "obligations" &&
    segments[2] !== "new" &&
    searchParams.has("mode", "propose")
  );
}
