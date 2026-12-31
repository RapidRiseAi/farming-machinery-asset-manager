import { CheckIcon } from "./icons";

/**
 * What something is, and what can be done with it: a sentence and a ticked line for each point. The "What is this?"
 * pop-up of a page and the answers on /help say it the same way; /help used to run the points together as one sentence.
 */
export function AnswerLines({ what, does }: { what: string; does: readonly string[] }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-base leading-relaxed text-sand-700">{what}</p>
      {does.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {does.map((line) => (
            <li key={line} className="flex items-start gap-2.5 text-sm text-sand-700">
              <span className="mt-0.5 shrink-0 text-base text-brand-ink"><CheckIcon /></span>
              <span className="min-w-0">{line}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
