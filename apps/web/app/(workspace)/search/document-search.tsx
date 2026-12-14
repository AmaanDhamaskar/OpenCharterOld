"use client";

import {
  compareVaultSearchResults,
  vaultSearchLimits,
} from "@opencharter/core";
import { Button, Input } from "@opencharter/ui";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { searchVault } from "../../../lib/vault/search";

type SearchWindow = Awaited<ReturnType<typeof searchVault>>;
type SearchState = SearchWindow & { query: string };

const searchEndpoint = "/api/vault/search";
const errors = {
  400: `Enter a search with at least one word and at most ${vaultSearchLimits.queryUnits} characters.`,
  401: "Sign in again to search documents.",
  403: "Your current access does not allow this search.",
  unavailable: "Search is unavailable. Try again.",
} as const;

function searchStatus(search: SearchState) {
  const count = search.results.length;
  if (search.nextAfterDocumentId) {
    if (!count) return "No matches so far. More documents remain.";
    return `${count} ${count === 1 ? "match" : "matches"} so far. More documents remain.`;
  }
  if (!count) return "No matching documents.";
  return `${count} ${count === 1 ? "match" : "matches"}. Search complete.`;
}

export function DocumentSearch({
  expectedCompanyId,
  expectedUserId,
}: {
  expectedCompanyId: string;
  expectedUserId: string;
}) {
  const [search, setSearch] = useState<SearchState | null>(null);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function load(query: string, previous: SearchState | null) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    if (!previous) setSearch(null);
    setError("");
    setProgress(
      previous ? "Searching more documents…" : "Searching documents…",
    );

    function moveFocus() {
      if (document.activeElement === moreButton.current)
        status.current?.focus();
    }

    try {
      const response = await fetch(searchEndpoint, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query,
          afterDocumentId: previous?.nextAfterDocumentId ?? null,
          expectedCompanyId,
          expectedUserId,
        }),
        cache: "no-store",
        mode: "same-origin",
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok) {
        moveFocus();
        setSearch(null);
        const code = response.status;
        setError(
          code === 400 || code === 401 || code === 403
            ? errors[code]
            : errors.unavailable,
        );
        return;
      }
      const window = (await response.json()) as SearchWindow;
      if (!window.nextAfterDocumentId) moveFocus();
      const results = [...(previous?.results ?? []), ...window.results].sort(
        compareVaultSearchResults,
      );
      setSearch({
        query,
        nextAfterDocumentId: window.nextAfterDocumentId,
        results,
      });
    } catch {
      if (controller.signal.aborted) return;
      moveFocus();
      setSearch(null);
      setError(errors.unavailable);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setProgress("");
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new FormData(event.currentTarget).get("query");
    if (typeof query === "string") void load(query, null);
  }

  return (
    <div className="grid gap-4">
      <form
        role="search"
        aria-label="Document search"
        action={searchEndpoint}
        method="post"
        onSubmit={submit}
        className="grid max-w-xl gap-2"
      >
        <label htmlFor="vault-search-query" className="font-semibold">
          Search terms
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="vault-search-query"
            name="query"
            type="search"
            required
            maxLength={vaultSearchLimits.queryUnits}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error === errors[400] || undefined}
            className="min-w-0 flex-1"
          />
          <Button
            type="submit"
            variant="primary"
            aria-disabled={Boolean(progress)}
          >
            Search
          </Button>
        </div>
      </form>

      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className="text-text-secondary"
      >
        {progress || (search ? searchStatus(search) : "")}
      </p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {search && search.results.length > 0 && (
        <ol
          aria-label="Document matches"
          className="divide-y divide-outline-subtle rounded-card border border-outline-subtle"
        >
          {search.results.map(({ title, source, snippet, href }) => (
            <li
              key={`${source.versionId}/${source.page}/${source.start}/${source.end}`}
              className="grid gap-1 p-3 wrap-anywhere sm:p-4"
            >
              <Link
                href={`${href}?page=${source.page}`}
                prefetch={false}
                className="w-fit font-semibold text-accent underline underline-offset-2"
              >
                <bdi>{title}</bdi> · Page {source.page}
              </Link>
              <p dir="auto" className="whitespace-pre-wrap text-text-secondary">
                {snippet}
              </p>
            </li>
          ))}
        </ol>
      )}
      {search?.nextAfterDocumentId && (
        <Button
          ref={moreButton}
          type="button"
          variant="secondary"
          aria-disabled={Boolean(progress)}
          className="w-fit"
          onClick={() => void load(search.query, search)}
        >
          Search more documents
        </Button>
      )}
    </div>
  );
}
