import { Fragment } from "react";

/**
 * An email address that breaks where a person would break it (28 Dec 2026, open request 48): before the "@", or after a
 * dot, a plus or a dash of the name before it. `break-all` tore one anywhere, so a phone read "...@gmail.co" and "m" on
 * the next line. Only a piece longer than the whole line still breaks inside a word.
 */
export function EmailText({ value }: { value: string }) {
  const at = value.lastIndexOf("@");
  const name = at > 0 ? value.slice(0, at) : value;
  return (
    <span className="break-words">
      {(name.match(/[^.+_-]*[.+_-]|[^.+_-]+$/g) ?? [name]).map((piece, i) => (
        <Fragment key={i}>{i > 0 ? <wbr /> : null}{piece}</Fragment>
      ))}
      {at > 0 ? <><wbr />{value.slice(at)}</> : null}
    </span>
  );
}
